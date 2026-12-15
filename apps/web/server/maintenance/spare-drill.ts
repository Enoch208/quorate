import { setTimeout as wait } from 'node:timers/promises'
import { pitch } from '@quorate/domain'
import type { Transfer } from '../payments/port.ts'
import { operating } from '../payments/store.ts'
import { authorise, checkChannel, type Context, requireSafe, revisionKey } from './authority.ts'
import { dateKey, enrol, health, limits } from './pool.ts'
import { lockPool, type Tx } from './schema.ts'
import { append, checkFence, type Drill, journal, type Plan, register, steps } from './spare-gate.ts'
import { checkSpare, holdEvidence, instruction, primaryStatus, released } from './spare-proof.ts'

export type Mode = 'plan' | '--apply' | 'audit' | '--release'
type Notify = (event: object) => void

async function approved(tx: Tx, ctx: Context, plan: Plan) {
  const m = authorise(ctx)
  requireSafe(m.spare && m.validUntil - Date.now() > 60_000 && dateKey(ctx) === plan.day, 'SPARE_APPROVAL_EXPIRES')
  const [clock] = await tx`SELECT abs(extract(epoch FROM clock_timestamp())*1000-${Date.now()}::numeric)<5000 AS valid`
  requireSafe(clock?.valid, 'CLOCK_SKEW')
  await checkFence(tx,ctx,plan)
  await limits(ctx,tx,pitch)
}

async function planDrill(ctx: Context, primary: string) {
  const checked = await checkSpare(ctx)
  await ctx.db.begin(async tx => {
    await lockPool(tx,ctx.p.pool)
    const used = await tx`SELECT pool FROM q_demo_pools WHERE pool=${ctx.p.pool}`
    requireSafe(!used.length, 'FRESH_SPARE_REQUIRED')
    await enrol(tx,ctx)
    await register(tx,ctx,primary,dateKey(ctx))
    const run = await journal(tx,ctx)
    requireSafe(run, 'MISSING_DRILL')
    await approved(tx,ctx,run.plan)
  })
  return checked
}

async function observe(ctx: Context, t: Transfer, terminal: boolean) {
  for (let i=0;i<60;i++) {
    const ev = await ctx.port.observe(t)
    if (ev.status === 'released' || (!terminal && ev.status === 'held')) return ev
    requireSafe(ev.status !== 'paid', 'UNEXPECTED_SETTLEMENT')
    await wait(300)
  }
  throw new Error('The original hold needs another check.')
}

async function send(ctx: Context, run: Drill, t: Transfer, print: Notify) {
  const authorize = async (step?: number) => {
    requireSafe(await operating(ctx.db,ctx.p.pool), 'PAYMENT_WORKER_STALE')
    await ctx.db.begin(async tx => {
      await lockPool(tx,ctx.p.pool)
      await approved(tx,ctx,run.plan)
      if (step) await append(tx,ctx,run.plan,step,{ ...t,amount:String(t.amount) })
    })
  }
  await checkSpare(ctx)
  await authorize()
  await ctx.port.ready(t.from,t.to,t.amount)
  const invoice = await ctx.port.invoice(t)
  await authorize(run.events.length)
  try {
    await ctx.port.send(t,invoice,() => authorize())
  } catch (error) {
    print({ phase:'send-unconfirmed', hash:t.hash })
    const ev = await ctx.port.observe(t)
    if (ev.status !== 'held' && ev.status !== 'pending') throw error
  }
}

async function confirmRelease(ctx: Context, plan: Plan, t: Transfer, step: number) {
  const ev = await observe(ctx,t,true)
  requireSafe(released(ev), 'UNVERIFIED_RELEASE')
  await checkChannel(ctx,ctx.grant.manifest.channels[0],0n)
  await append(ctx.db,ctx,plan,step,{ hash:t.hash, sender:ev.sender, receiver:ev.receiver, fee:String(ev.fee) })
}

async function exercise(ctx: Context, run: Drill, print: Notify, releaseOnly = false) {
  const { plan, events } = run
  const reverse = events.length <= 3
  const step = reverse ? 1 : 4
  const t = instruction(plan,reverse)
  if (events.length === step) {
    requireSafe(!releaseOnly, 'NOTHING_TO_RELEASE')
    await send(ctx,run,t,print)
  }
  const ev = await observe(ctx,t,false)
  if (events.length <= step+1) {
    requireSafe(ev.status === 'held','MISSING_HOLD_EVIDENCE')
    try {
      const queue = await health(ctx)
      requireSafe(!queue.ready && queue.status === 'queue','SPARE_NOT_FENCED')
      const evidence = { ...await holdEvidence(ctx,reverse,ev), status:queue.status, reason:queue.reason }
      await append(ctx.db,ctx,plan,step+1,{ hash:t.hash,...evidence })
      print({ phase:steps[step+1], ...evidence })
    } finally {
      await ctx.port.cancel(t)
    }
  } else if (ev.status === 'held') await ctx.port.cancel(t)
  await confirmRelease(ctx,plan,t,step+2)
  print({ phase:steps[step+2], observed:'Failed / Cancelled' })
}

async function verify(ctx: Context, run: Drill) {
  for (const reverse of [true,false]) {
    const t = instruction(run.plan,reverse)
    requireSafe(released(await ctx.port.observe(t)), 'UNVERIFIED_RELEASE')
  }
  await checkChannel(ctx,ctx.grant.manifest.channels[0],0n)
}

async function execute(ctx: Context, primary: string, mode: Mode, print: Notify) {
  let run = await journal(ctx.db,ctx)
  if (mode === '--release') {
    requireSafe(run && run.plan.primary === primary && run.plan.grant === revisionKey(ctx),'SPARE_SCOPE_CHANGED')
    requireSafe([2,3,5,6].includes(run.events.length),'NOTHING_TO_RELEASE')
    await exercise(ctx,run,print,true)
    run = await journal(ctx.db,ctx)
  }
  const stopped = await primaryStatus(ctx,primary)
  if (!run && mode === 'plan') return { primary:stopped, spare:await checkSpare(ctx), status:'queue', reason:'CANARY_REQUIRED' }
  if (!run && mode === '--apply') {
    print({ primary:stopped, spare:await planDrill(ctx,primary), status:'queue' })
    run = await journal(ctx.db,ctx)
  }
  requireSafe(run && run.plan.primary === primary && run.plan.grant === revisionKey(ctx),'SPARE_SCOPE_CHANGED')
  while (mode === '--apply' && run.events.length < 7) {
    await exercise(ctx,run,print)
    run = await journal(ctx.db,ctx)
    requireSafe(run, 'MISSING_DRILL')
  }
  if (run.events.length >= 7) {
    await verify(ctx,run)
    if (mode === '--apply' && run.events.length === 7) {
      const proof = await checkSpare(ctx)
      const {plan} = run
      await ctx.db.begin(async tx => {
        await lockPool(tx,ctx.p.pool)
        await approved(tx,ctx,plan)
        await append(tx,ctx,plan,7,proof)
      })
      run = await journal(ctx.db,ctx)
      requireSafe(run, 'MISSING_DRILL')
    }
  }
  const spare = await health(ctx,'A')
  return { primary:stopped, status:spare.ready ? 'ready' : 'queue', selected:spare.ready ? ctx.p.pool : null,
    spare, events:run.events.map(e => ({ recorded:e.recorded, ...JSON.parse(e.evidence) })) }
}

export async function drill(ctx: Context, primary: string, mode: Mode, print: Notify) {
  requireSafe(!ctx.clock && /^[0-9a-f]{64}$/.test(primary) &&
    ['plan','audit','--apply','--release'].includes(mode),'INVALID_SPARE')
  if (mode === 'plan' || mode === 'audit') return execute(ctx,primary,mode,print)
  const sql = await ctx.db.reserve()
  const key = `F30-hold-v1/${ctx.p.pool}`
  let locked = false
  try {
    const [row] = await sql`SELECT pg_try_advisory_lock(hashtextextended(${key},0)) AS held`
    requireSafe(row.held,'SPARE_BUSY')
    locked = true
    return await execute(ctx,primary,mode,print)
  } finally {
    if (locked) await sql`SELECT pg_advisory_unlock(hashtextextended(${key},0))`
    sql.release()
  }
}
