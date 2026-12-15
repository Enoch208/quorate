import { randomUUID } from 'node:crypto'
import { apply as change } from '../payments/engine.ts'
import { decode, encode } from '../payments/journal.ts'
import { revise } from '../payments/store.ts'
import {
  authorise, canary, type Context, fingerprint, now, preflight, Refusal, requireSafe, revisionKey,
} from './authority.ts'
import { sealedPlan, terminal } from './business.ts'
import { createCredits, deliver, type Job, outstanding } from './outbox.ts'
import { dateKey, limits } from './pool.ts'
import { fixture, lockPool, log } from './schema.ts'

type Stage = {
  status: string
  run?: string
  token?: string
  game?: string
  amount?: string
  job?: Job
}

async function prepare(ctx: Context, apply: boolean): Promise<Stage> {
  const { pool } = authorise(ctx)
  return ctx.db.begin(async tx => {
    await lockPool(tx, pool)
    const [r] = await tx`SELECT r.*,p.authority,p.stopped,p.grant_hash AS current_hash,
      r.lease_until>clock_timestamp() AS busy FROM q_demo_runs r JOIN q_demo_pools p ON p.pool=r.pool
      WHERE r.pool=${pool} AND r.state NOT IN ('abandoned','retired') FOR UPDATE`
    if (!r) return { status: 'idle' }
    const run: string = r.run
    requireSafe(!r.stopped && fingerprint(ctx) === r.authority && r.current_hash === revisionKey(ctx) &&
      r.grant_hash === r.current_hash && r.manifest === encode(ctx.grant), 'STALE_GRANT')
    if (r.busy || r.state === 'quarantined') return { run, status: r.busy ? 'busy' : r.state }
    if (apply) await tx`UPDATE q_demo_pools SET checked=clock_timestamp() WHERE pool=${pool}`
    if (r.state === 'quoted') {
      if (r.until_at.getTime() > now(ctx)) return { run, status: 'quoted' }
      if (apply) {
        await tx`UPDATE q_demo_runs SET state='abandoned' WHERE run=${run}`
        await log(tx, run, 'quote-expired')
      }
      return { run, status: 'expired' }
    }
    const [row] = await tx`SELECT data FROM q_games WHERE pool=${pool} AND id=${r.game} FOR UPDATE`
    requireSafe(row, 'GAME_MISSING')
    const g = decode(row.data)
    requireSafe(g.id === r.game && g.pool === pool && fixture(g) === r.fixture, 'FIXTURE_CHANGED')
    if (r.state === 'active' && !terminal(g, now(ctx), !!ctx.grant.manifest.rehearsal)) {
      const cutoff = Math.min(Date.parse(g.slot.deadline), Date.parse(g.inventory?.expiresAt ?? '') - 180000)
      if (g.engine.state === 'open' && !g.lease && now(ctx) >= cutoff)
        return { run, status: 'cancel-open', game: g.id }
      return { run, status: 'active' }
    }
    const result = await sealedPlan(tx, ctx, g, r.scenario)
    const amount = String(result.controlled)
    if (r.state === 'sealed') requireSafe(r.source_digest === result.source && r.receipt === result.receipt &&
      r.principal === amount, 'SEALED_SOURCE_CHANGED')
    if (!apply) return { run, status: 'plan', amount }
    if (r.state === 'active') {
      await limits(ctx, tx, result.controlled)
      await tx`UPDATE q_demo_runs SET state='sealed',receipt=${result.receipt},source_digest=${result.source},
        principal=${amount},budget_day=${dateKey(ctx)},sealed_at=clock_timestamp() WHERE run=${run}`
      await createCredits(tx, ctx, run, g, result)
      await log(tx, run, 'sealed', result.source)
    }
    const token = randomUUID()
    const job = await outstanding(tx, ctx, run, token, g, result)
    await tx`UPDATE q_demo_runs SET lease=${token},lease_until=clock_timestamp()+interval '90 seconds'
      WHERE run=${run}`
    return { run, token, status: job ? 'credit' : 'reconcile', job }
  })
}

async function release(ctx: Context, run: string, token: string, outcome: string) {
  await ctx.db.begin(async tx => {
    const [r] = await tx`SELECT run,receipt,scenario,game,source_digest FROM q_demo_runs
      WHERE run=${run} AND state='sealed' AND lease=${token} AND lease_until>clock_timestamp() FOR UPDATE`
    if (!r) return
    if (outcome === 'retired') {
      const m = authorise(ctx)
      const [row] = await tx`SELECT data FROM q_games WHERE pool=${m.pool} AND id=${r.game} FOR UPDATE`
      const g = decode(row.data)
      const result = await sealedPlan(tx, ctx, g, r.scenario)
      requireSafe(result.source === r.source_digest && result.receipt === r.receipt &&
        !await outstanding(tx, ctx, run, token, g, result), 'RECONCILIATION_FAILED')
      await tx`UPDATE q_demo_pools SET rotated=clock_timestamp() WHERE pool=${m.pool}`
      await log(tx, run, 'retired', r.source_digest)
    }
    await tx`UPDATE q_demo_runs SET lease=NULL,lease_until=NULL,
      state=CASE WHEN ${outcome}='retired' THEN 'retired' WHEN ${outcome}='blocked' THEN 'quarantined' ELSE state END,
      reason=${outcome} WHERE run=${run}`
  })
}

export async function sweep(ctx: Context, apply = false) {
  await canary(ctx)
  const step = await prepare(ctx, apply)
  const { run, token, job } = step
  if (!apply || !run) return step
  if (step.status === 'cancel-open' && step.game) {
    await revise(ctx.db, ctx.p.pool, step.game, 'worker', 'maintenance-timeout', g => {
      if (g.engine.state === 'open' && !g.lease) change(g.engine, { type: 'cancel' })
    })
    return { run, status: 'cancelling' }
  }
  if (!token) return step
  let status = 'reconcile'
  try {
    if (job) status = await deliver(ctx, job)
    else {
      await preflight(ctx)
      status = 'retired'
    }
  } catch (err) {
    status = err instanceof Refusal ? err.message : 'RECHECK_ORIGINAL'
  }
  await release(ctx, run, token, status)
  return { run, status }
}
