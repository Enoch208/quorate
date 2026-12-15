import type { Leg } from '../payments/engine.ts'
import {
  type Attempt, check, decrypt, encode, grant, type RecordGame, transfer, wrapInvoice,
} from '../payments/journal.ts'
import type { Observation } from '../payments/port.ts'
import { authorise, checkChannel, type Context, now, requireSafe, revisionKey } from './authority.ts'
import type { plan } from './business.ts'
import { log, type Tx } from './schema.ts'

type Plan = ReturnType<typeof plan>
type Target = Plan['targets'][number]
type State = 'planned' | 'sending' | 'settling' | 'verified' | 'blocked'
export type Job = {
  run: string
  token: string
  source: string
  credit: Target
  status: State
  attempt: Attempt
  game: RecordGame
}

function legFor(target: Target): Leg {
  return {
    id: `maintenance-${target.actor}`, kind: 'refund', player: target.actor, amount: BigInt(target.amount),
    dispatched: false, status: 'new', decision: 'settle',
  }
}

export async function createCredits(tx: Tx, ctx: Context, run: string, g: RecordGame, plan: Plan) {
  for (const target of plan.targets) {
    const scoped = { ...g, attempts: [] as Attempt[] }
    grant(ctx.p, scoped, legFor(target))
    const [attempt] = scoped.attempts
    requireSafe(!attempt.approval, 'EXTERNAL_WALLET')
    const [row] = await tx`SELECT id FROM q_games WHERE strpos(data,${attempt.hash}) > 0 LIMIT 1`
    requireSafe(!row, 'BUSINESS_HASH')
    await tx`INSERT INTO q_demo_credits(run,actor,destination,amount,hash,attempt,status)
      VALUES(${run},${target.actor},${target.destination},${target.amount},${attempt.hash},${encode(attempt)},'planned')`
  }
}

function confirmed(ev: Observation) {
  return ev.status === 'paid' && ev.sender === 'Success' && ev.receiver === 'Paid' && ev.fee === 0n
}

export async function outstanding(tx: Tx, ctx: Context, run: string, token: string, game: RecordGame, result: Plan) {
  const rows = await tx`SELECT c.*,p.hash AS collision FROM q_demo_credits c LEFT JOIN q_payments p ON p.hash=c.hash
    WHERE run=${run} ORDER BY actor`
  requireSafe(rows.length === result.targets.length, 'MISSING_CREDITS')
  let selected: Job | undefined
  for (const [i, row] of rows.entries()) {
    const credit = result.targets[i]
    const attempt: Attempt = JSON.parse(row.attempt)
    requireSafe(row.actor === credit.actor && String(row.amount) === credit.amount && !row.collision &&
      row.destination === credit.destination && row.hash === attempt.hash, 'RESET_MISMATCH')
    check(ctx.p, game, legFor(credit), attempt)
    if (row.status === 'verified') {
      const ev = JSON.parse(row.proof)
      requireSafe(row.verified && ev.hash === row.hash && ev.sender === 'Success' && ev.receiver === 'Paid' &&
        ev.fee === '0' && ev.status === 'paid', 'MISSING_RECEIPT')
    } else if (!selected) {
      requireSafe(row.status !== 'blocked', 'OPERATOR_REQUIRED')
      selected = { run, token, game, source: result.source, credit, status: row.status, attempt }
    }
  }
  return selected
}

async function save(ctx: Context, job: Job, status: State, ev?: Observation) {
  const { run, token, source, attempt, credit } = job
  const m = authorise(ctx)
  const proof = ev ? encode({ hash: attempt.hash, status: ev.status, sender: ev.sender, receiver: ev.receiver,
    fee: String(ev.fee), observed: new Date(now(ctx)).toISOString() }) : null
  await ctx.db.begin(async tx => {
    const [guard] = await tx`SELECT r.run FROM q_demo_runs r JOIN q_demo_pools p ON p.pool=r.pool
      JOIN q_games g ON g.id=r.game AND g.pool=r.pool AND g.data=${encode(job.game)}
      WHERE r.run=${run} AND r.lease=${token} AND r.source_digest=${source} AND r.lease_until>clock_timestamp()
      AND NOT p.stopped AND r.state='sealed' AND r.grant_hash=p.grant_hash AND p.grant_hash=${revisionKey(ctx)}
      AND (${status !== 'sending' || !!ev} OR r.budget_day=${new Date(now(ctx)).toISOString().slice(0,10)})
      AND p.pool=${m.pool} AND p.expires>clock_timestamp() FOR UPDATE`
    requireSafe(guard, 'STALE_FENCE')
    const [changed] = await tx`UPDATE q_demo_credits SET attempt=${encode(attempt)},status=${status},
      verified=CASE WHEN ${status}='verified' THEN clock_timestamp() ELSE NULL END, proof=${proof}
      WHERE run=${run} AND hash=${attempt.hash} AND destination=${credit.destination} AND actor=${credit.actor}
      AND amount=${credit.amount} AND status=${job.status} RETURNING actor`
    requireSafe(changed, 'STALE_CREDIT')
    await log(tx, run, status, proof ?? attempt.hash)
  })
  job.status = status
}

export async function deliver(ctx: Context, job: Job) {
  const { port, p } = ctx
  const { credit, game, attempt: a } = job
  const channel = authorise(ctx).channels.find(c => c.actor === credit.actor)
  requireSafe(channel && credit.destination === channel.key && credit.actor !== ctx.grant.manifest.independent,
    'DESTINATION_CHANGED')
  const leg = legFor(credit)
  check(p, game, leg, a)
  const t = transfer(leg, a)
  if (job.status === 'planned') {
    await checkChannel(ctx, channel, t.amount)
    await port.ready(t.from, t.to, t.amount)
    await save(ctx, job, 'planned')
    const address = await port.invoice(t)
    a.address = wrapInvoice(p.key, a.hash, address)
    a.sent = true
    a.stage = 'sent'
    await checkChannel(ctx, channel, t.amount)
    await save(ctx, job, 'sending')
    await port.send(t, address, () => save(ctx, job, 'sending'))
  }
  let ev = await port.observe(t)
  if (ev.status === 'held' && ev.fee === 0n && ev.sender === 'Inflight' && ev.receiver === 'Received' &&
    (ev.marginMs ?? 0) > 360000) {
    await checkChannel(ctx, channel, t.amount, true)
    a.stage = 'settle'
    await save(ctx, job, 'settling', ev)
    await port.settle(t, decrypt(p.key, `secret/${a.hash}`, a.secret))
    ev = await port.observe(t)
  }
  if (confirmed(ev)) {
    await checkChannel(ctx, channel, 0n)
    a.stage = 'done'
    await save(ctx, job, 'verified', ev)
  } else {
    const failed = ev.fee !== 0n || ev.status === 'released' || ev.inactive || ev.status === 'paid'
    await save(ctx, job, failed ? 'blocked' : job.status, ev)
  }
  return job.status
}
