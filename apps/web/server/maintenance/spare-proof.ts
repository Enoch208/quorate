import { paidGame, pitch, unit } from '@quorate/domain'
import { digest } from '../payments/config.ts'
import { decode, type RecordGame, transfer } from '../payments/journal.ts'
import type { Observation, Transfer } from '../payments/port.ts'
import { probeKey } from '../payments/probe.ts'
import { operating } from '../payments/store.ts'
import { authorise, type Context, type Manifest, preflight, requireSafe, signedBytes } from './authority.ts'
import { limits } from './pool.ts'
import { type Plan, size } from './spare-gate.ts'

export const amountFloor = 18n * unit

export async function primaryStatus(ctx: Context, primary: string) {
  requireSafe(primary && /^[a-f0-9]{64}$/.test(primary) && primary !== ctx.p.pool, 'PRIMARY_POOL_REQUIRED')
  const [old] = await ctx.db`SELECT p.stopped,p.grant_hash,r.manifest,r.budget_day::text AS day,
    r.budget_day=(clock_timestamp() AT TIME ZONE 'UTC')::date AS today
    FROM q_demo_pools p JOIN q_demo_runs r ON p.pool=r.pool AND r.grant_hash=p.grant_hash
    WHERE p.pool=${primary} AND r.principal>0 AND r.state='retired' ORDER BY r.budget_day DESC LIMIT 1`
  requireSafe(old?.stopped, 'STOPPED_PRIMARY_REQUIRED')
  const manifest: Manifest = JSON.parse(old.manifest).manifest
  requireSafe(manifest.pool === primary && digest(signedBytes(manifest)) === old.grant_hash, 'PRIMARY_AUTHORITY_CHANGED')
  const [usage] = await ctx.db`SELECT count(*)::int AS runs,sum(principal)::text AS principal
    FROM q_demo_runs WHERE pool=${primary} AND budget_day=${old.day} AND principal>0`
  const spent = BigInt(usage.principal)
  const cap = BigInt(manifest.dailyPrincipal)
  requireSafe(usage.runs <= manifest.dailyCount && spent <= cap &&
    (usage.runs === manifest.dailyCount || spent + pitch > cap), 'EXHAUSTED_BUDGET_REQUIRED')
  return {
    stopped:true, budgetDay:old.day, today:old.today, count:usage.runs, capCount:manifest.dailyCount,
    principal:usage.principal, capPrincipal:manifest.dailyPrincipal, nextRunOnBudgetDay:'DAILY_LIMIT',
  }
}

export function released(ev: Observation) {
  return ev.status === 'released' && ev.sender === 'Failed' && ev.receiver === 'Cancelled' && ev.fee === 0n
}

async function baseline(ctx: Context) {
  const m = authorise(ctx)
  const [probe] = await ctx.db`SELECT data FROM q_probes WHERE pool=${probeKey(ctx.p)} AND passed`
  requireSafe(probe && digest(probe.data) === m.canary, 'CANARY_CHANGED')
  const data = decode(probe.data) as unknown as { game: RecordGame }
  const { legs } = data.game.engine
  const attempts = data.game.attempts
  requireSafe(legs.length === 3 && attempts.length === 3 && new Set(attempts.map(a => a.hash)).size === 3, 'CANARY_CHANGED')
  for (const [i,leg] of legs.entries()) {
    requireSafe(leg.player === 'P01' && leg.kind === (i === 2 ? 'refund' : 'hold') &&
      leg.amount === (i === 2 ? paidGame.credit : size) && attempts[i].leg === leg.id, 'CANARY_CHANGED')
    const ev = await ctx.port.observe(transfer(leg,attempts[i]))
    requireSafe(i ? ev.status === 'paid' && ev.sender === 'Success' && ev.receiver === 'Paid' && ev.fee === 0n :
      released(ev), 'CANARY_WALLET_MISMATCH')
  }
  return m.canary
}

export async function checkSpare(ctx: Context) {
  const m = authorise(ctx)
  requireSafe(m.spare === 'F30-hold-v1', 'DEDICATED_GRANT_REQUIRED')
  const reverse = BigInt(m.channels[0].reverse)
  requireSafe(reverse >= amountFloor && reverse-size < amountFloor, 'REVERSE_WINDOW_REQUIRED')
  requireSafe(await operating(ctx.db,m.pool), 'PAYMENT_WORKER_STALE')
  const room = await limits(ctx,ctx.db,pitch)
  await preflight(ctx)
  const canary = await baseline(ctx)
  return { room, canary, channelCount:m.channels.length, reverse:String(reverse), whileHeld:String(reverse-size) }
}

export const instruction = (plan: Plan, reverse: boolean): Transfer => ({
  from:reverse ? 'V' : 'P01', to:reverse ? 'P01' : 'V', hash:reverse ? plan.reverse : plan.forward, amount:size,
})

export async function holdEvidence(ctx: Context, reverse: boolean, ev: Observation) {
  const c = ctx.grant.manifest.channels[0]
  const { sender:a,receiver:b,channelId,outpoint } = await ctx.port.snapshot('P01','V')
  const venue = b.local - b.offered
  const player = a.local - a.offered
  requireSafe(channelId === c.channel && outpoint === c.outpoint && a.local === b.remote && a.remote === b.local &&
    a.local === BigInt(c.outbound) && b.local === BigInt(c.reverse) && a.received === b.offered &&
    b.received === a.offered && b.offered === (reverse ? size : 0n) && a.offered === (reverse ? 0n : size) &&
    (!reverse || venue < amountFloor), 'SPARE_LOCK_MISMATCH')
  requireSafe(ev.status === 'held' && ev.sender === 'Inflight' && ev.receiver === 'Received' &&
    ev.fee === 0n && (ev.marginMs ?? 0) > 360_000, 'UNVERIFIED_LOCK')
  return { sender:ev.sender, receiver:ev.receiver, margin:ev.marginMs,
    reverseAvailable:String(venue), outboundAvailable:String(player), floor:String(amountFloor) }
}
