import { setTimeout as wait } from 'node:timers/promises'
import { pitch } from '@quorate/domain'
import { type Context, now, requireSafe, revisionKey } from './authority.ts'
import { auditRun, rehearsalGrant, snapshot } from './evidence.ts'
import { advance } from './fixture.ts'
import { health, limits, seriesKind, seriesRequest, start } from './pool.ts'
import { log } from './schema.ts'
import { sweep } from './worker.ts'

export type Options = {
  mode:'plan'|'audit'|'apply'
  until?:number
  print?:(value:unknown) => void
  pause?:(ms:number) => Promise<void>
  stopped?:() => boolean
}

async function reset(ctx: Context, index: number, run: string) {
  if (index !== 1) return (await sweep(ctx,true)).status
  const {db,port} = ctx
  const [seventh] = await db`SELECT hash,status FROM q_demo_credits WHERE run=${run} AND actor='P07'`
  if (seventh?.status === 'sending') {
    const [lost] = await db`SELECT detail FROM q_demo_journal WHERE run=${run} AND event='lost-seventh'`
    requireSafe(lost?.detail === seventh.hash,'SEVENTH_UNCERTAIN')
    await db.begin(async tx => {
      const [resumed] = await tx`SELECT id FROM q_demo_journal WHERE run=${run} AND event='resumed-seventh'`
      if (!resumed) await log(tx,run,'resumed-seventh',seventh.hash)
    })
  }
  let interrupted = false
  const result = await sweep({...ctx,port:{
    ...port,
    async send(t,address,approve) {
      if (t.to !== 'P07') return port.send(t,address,approve)
      const completed = await db`SELECT actor FROM q_demo_credits WHERE run=${run} AND status='verified'`
      requireSafe(completed.length === 6 && seventh?.status === 'planned' && t.hash === seventh.hash,
        'UNEXPECTED_SEVENTH')
      await port.send(t,address,approve)
      await db.begin(tx => log(tx,run,'lost-seventh',t.hash))
      interrupted = true
      throw new Error('Rehearsal discards the seventh successful send reply.')
    },
  }},true)
  return interrupted ? 'restart-required' : result.status
}

async function progress(ctx: Context, index: number) {
  const [r] = await ctx.db`SELECT run,game,state,grant_hash,scenario FROM q_demo_runs WHERE pool=${ctx.p.pool}
    AND request=${seriesRequest(index)}`
  if (r) requireSafe(r.grant_hash === revisionKey(ctx) && r.scenario === seriesKind(index),'GRANT_CHANGED')
  return r
}

async function step(ctx: Context, index: number, options: Options) {
  const kind = seriesKind(index)
  const print = options.print ?? (() => {})
  const pause = options.pause ?? wait
  const until = Date.now() + 15*60_000
  let previous = ''
  for (;;) {
    const m = rehearsalGrant(ctx)
    if (options.stopped?.()) return 'paused'
    requireSafe(Date.now() < until,'TIMEOUT_CHECK_ORIGINAL')
    const row = await progress(ctx,index)
    if (!row) {
      requireSafe(m.validUntil > now(ctx) + 15*60_000,'EXPIRING_GRANT')
      const created = await start(ctx,seriesRequest(index),kind)
      print({index,kind,status:'published',run:created.run,game:created.game})
      continue
    }
    const {run,game,state} = row
    if (state === 'retired') {
      await snapshot(ctx,run,'after')
      if (index === 1) for (let i=0;i<2;i++)
        requireSafe((await sweep(ctx)).status === 'idle','UNEXPECTED_ACTIVE_RUN')
      return 'retired'
    }
    requireSafe(state === 'active' || state === 'sealed','RUN_FENCED')
    let phase = state === 'active' ? await advance(ctx,run,game,kind) : 'finished'
    if (phase === 'finished') {
      phase = await reset(ctx,index,run)
      if (phase === 'restart-required') return phase
      requireSafe(['sending','settling','busy','RECHECK_ORIGINAL','verified','retired'].includes(phase),phase)
    }
    if (previous !== phase) print({index,status:phase})
    previous = phase
    if (['waiting','busy','sending','settling','RECHECK_ORIGINAL'].includes(phase)) await pause(350)
  }
}

export async function rehearse(ctx: Context, options: Options) {
  const {pool} = rehearsalGrant(ctx)
  const goal = options.until ?? 27
  requireSafe(Number.isInteger(goal) && goal > 0 && goal <= 27,'INVALID_LIMIT')
  const emit = options.print ?? (() => {})
  const budget = await limits(ctx,ctx.db,0n)
  const rows = await ctx.db`SELECT state,request,grant_hash,principal FROM q_demo_runs WHERE pool=${pool}
    ORDER BY request`
  requireSafe(rows.length <= 27 && rows.every((r,i) => r.request === seriesRequest(i+1) &&
    r.grant_hash === revisionKey(ctx) && (i === rows.length-1 || r.state === 'retired')), 'UNRELATED_RUN')
  const completed = rows.filter(r => r.state === 'retired').length
  const remaining = 26 - rows.filter(r => BigInt(r.principal ?? 0)>0n).length
  const ready = await health(ctx,completed === 25 ? 'A0' : 'A')
  if (options.mode === 'plan') return {completed,remaining,goal,budget,ready}
  if (options.mode === 'apply') requireSafe(budget.runsLeft >= remaining &&
    BigInt(budget.remaining) >= pitch * BigInt(remaining),'DAILY_LIMIT')
  const observed = options.mode === 'audit' ? new Set<string>() : undefined
  let total = 0n
  let verified = 0
  for (let index=1;index<=(options.mode === 'audit' ? completed : goal);index++) {
    if (options.mode === 'apply' && index >= rows.length) {
      const status = await step(ctx,index,options)
      if (status !== 'retired') return {status,index,verified}
    }
    const evidence = await auditRun(ctx,index,observed)
    total += BigInt(evidence.reset)
    verified += evidence.credits
    emit(evidence)
  }
  const count = options.mode === 'audit' ? completed : goal
  if (count===27) requireSafe(total === 26n*pitch && verified === 260,'INCOMPLETE_SERIES')
  const after = await health(ctx)
  return {status:count===27 ? 'completed' : 'partial',count,verified,principal:String(total),
    budget:await limits(ctx,ctx.db,0n),health:after}
}
