import { setTimeout as wait } from 'node:timers/promises'
import { display, football, pitch } from '@quorate/domain'
import type { Command } from '../../lib/testnet.ts'
import { createGame, Problem } from '../payments/booking.ts'
import { digest, players } from '../payments/config.ts'
import { eligible } from '../payments/engine-model.ts'
import { encode, type RecordGame } from '../payments/journal.ts'
import { service } from '../payments/service.ts'
import { load, operating, publish } from '../payments/store.ts'
import { fresh } from '../payments/work.ts'
import { abandonAtHolds, checkpoint, evidence, type Phase, quoteProof, request, verifyRun } from './abandon-proof.ts'
import { authorise, type Context, fingerprint, preflight, requireSafe, revisionKey } from './authority.ts'
import { terminal } from './business.ts'
import { limits, reservePool } from './pool.ts'
import { gateSpare } from './spare-gate.ts'
import { sweep } from './worker.ts'

type Options = {
  mode:'plan'|'apply'|'audit'
  pause?:(ms:number) => Promise<void>
  print?:(value:unknown) => void
  stopped?:() => boolean
}

const phases: Phase[] = ['quote','pending','committed']

async function inspect(ctx: Context, writing: boolean) {
  const m = authorise(ctx)
  const [info] = await ctx.db`SELECT clock_timestamp() AS wall,
    (SELECT row_to_json(p) FROM q_demo_pools p WHERE pool=${m.pool}) AS bound`
  if (ctx.p.database) requireSafe(Math.abs(info.wall.getTime()-Date.now()) < 2000,'CLOCK_SKEW')
  const p = info.bound
  const rows = await ctx.db`SELECT run,request,game,state,grant_hash,manifest,scenario,until_at,started,principal
    FROM q_demo_runs WHERE pool=${m.pool} AND (request LIKE 'F28-%' OR state NOT IN ('retired','abandoned'))
    ORDER BY started`
  requireSafe(rows.length <= 3 && rows.every((r,i) => r.request === request(phases[i]) && r.scenario === 'A' &&
    r.manifest === encode(ctx.grant) && r.grant_hash === revisionKey(ctx) &&
    (i === rows.length-1 || r.state === (i === 0 ? 'abandoned' : 'retired'))), 'UNRELATED_RUN')
  if (writing) {
    requireSafe(!p || (p.authority === fingerprint(ctx) && !p.stopped &&
      (p.grant_hash === revisionKey(ctx) || (!rows.length && m.revision > p.revision))), 'STALE_GRANT')
    requireSafe(await operating(ctx.db,m.pool),'PAYMENT_WORKER_STALE')
  }
  return rows
}

// Each slot is a one-minute practice event with a real 150 s funding window
// and at least 180 s between the cutoff and kickoff for recovery.
async function allocate(ctx: Context, phase: Phase) {
  const {db,p} = ctx
  const m = authorise(ctx)
  requireSafe(p.inventory?.practice && p.slot && m.validUntil > Date.now()+15*60_000,'EXPIRING_GRANT')
  await limits(ctx,db,pitch)
  const deadline = new Date(Date.now()+150000)
  const [slot] = await db`SELECT start_at FROM generate_series(${deadline}::timestamptz + interval '180 seconds',
    ${deadline}::timestamptz + interval '480 seconds',interval '1 minute') AS start_at
    WHERE NOT EXISTS (SELECT 1 FROM q_venue_slots WHERE resource=${`practice/${m.resource.toLowerCase()}`}
      AND status IN ('leased','booked') AND period && tstzrange(start_at,start_at+interval '1 minute','[)'))
    ORDER BY start_at LIMIT 1`
  requireSafe(slot,'NO_PRACTICE_WINDOW')
  const inventory = {...p.inventory,endsAt:new Date(slot.start_at.getTime()+60_000).toISOString()}
  const profile = {...p,inventory,slot:{...p.slot,inventory,deadline:deadline.toISOString(),startsAt:slot.start_at.toISOString()}}
  const g = createGame(profile,'P01')
  const lease = await reservePool(ctx,request(phase),'A',g)
  requireSafe(lease.token && lease.game === g.id,'USE_ORIGINAL_RUN')
  if (phase !== 'quote') requireSafe(await publish(db,g,profile,undefined,lease),'SLOT_UNAVAILABLE')
  await checkpoint(ctx,lease.run,'before')
  return {phase,run:lease.run,game:g.id,deadline:g.slot.deadline,kickoff:g.slot.startsAt}
}

async function submit(ctx: Context, g: RecordGame, actor: string, command: Command) {
  try {
    await service(ctx.db,ctx.p,actor,g.id,command)
    return command.action
  } catch (err) {
    if (err instanceof Problem && (await load(ctx.db,ctx.p,g.id))[0]?.version !== g.version) return 'waiting'
    throw err
  }
}

async function active(ctx: Context, run: string, game: string, phase: 'pending'|'committed') {
  const [g] = await load(ctx.db,ctx.p,game)
  const {id,version,engine:e} = g
  const paid = phase === 'committed'
  const calendarReference = `F28-${id}`
  requireSafe(g.inventory?.practice && g.inventory.resource === ctx.grant.manifest.resource &&
    (g.inventory.status === 'pending' || g.inventory.calendarReference === calendarReference) &&
    ['open',...(paid ? ['settling','funded','booked'] : ['cancelled'])].includes(e.state),'UNEXPECTED_BOOKING')
  if (g.lease) return 'waiting'
  if (terminal(g,Date.now())) {
    await verifyRun(ctx,run,phase,true)
    return 'terminal'
  }
  if (e.state === 'funded') return submit(ctx,g,'V',{action:'confirm',id,version})
  if (e.state !== 'open') return e.state
  if (Date.now() >= Date.parse(g.slot.deadline)) return 'waiting'
  if (g.inventory.status === 'pending') {
    await checkpoint(ctx,run,'before')
    return submit(ctx,g,'V',{action:'grant',id,version,attested:true,calendarReference})
  }
  const count = paid ? 10 : 1
  const index = e.players.length
  requireSafe(index <= count && e.players.every((p,i) => p.id === players[i]),'ROSTER_CHANGED')
  if (index < count) return submit(ctx,g,players[index],{action:'join',id,version,limit:display(football[index<7?2:0].share)})
  if (eligible(e).length !== count || !e.legs.every(l => fresh(g,l,Date.now()))) return 'waiting'
  if (!await evidence(ctx,run,'holds')) await abandonAtHolds(ctx,run,g)
  // Browser participants take no further action once abandoned. Only the
  // operator can confirm the committed booking after the worker collected it.
  if (!paid) return 'abandoned-pending'
  return submit(ctx,g,'P01',{action:'close',id,version})
}

async function drive(ctx: Context, phase: Phase, options: Options) {
  const end = Date.now()+20*60_000
  let previous = ''
  for (;;) {
    if (options.stopped?.()) return false
    requireSafe(Date.now() < end,'TIMEOUT_CHECK_ORIGINAL')
    const rows = await inspect(ctx,true)
    const row = rows.find(r => r.request === request(phase))
    if (!row) {
      const created = await allocate(ctx,phase)
      options.print?.(created)
      continue
    }
    const {run,game,state} = row
    if (state === (phase === 'quote' ? 'abandoned' : 'retired')) {
      await checkpoint(ctx,run,'after')
      if (phase === 'quote') await quoteProof(ctx,run)
      return true
    }
    let status: string
    if (phase === 'quote') {
      requireSafe(state === 'quoted','INVALID_QUOTE')
      await checkpoint(ctx,run,'before')
      status = Date.now() < row.until_at.getTime() ? 'quoted' : (await sweep(ctx,true)).status
      requireSafe(status === 'expired' || status === 'quoted','QUOTE_NOT_EXPIRED')
    } else {
      requireSafe(state === 'sealed' || state === 'active','FENCED_RUN')
      status = state === 'active' ? await active(ctx,run,game,phase) : 'terminal'
      if (status === 'terminal') {
        requireSafe(await evidence(ctx,run,'original'),'UNSEALED_EVIDENCE')
        const result = await sweep(ctx,true)
        requireSafe(result.run === run && ['sending','settling','busy','RECHECK_ORIGINAL','verified','retired'].includes(result.status),
          result.status)
        status = result.status
      }
    }
    if (status !== previous) options.print?.({phase,status})
    previous = status
    if (['grant','join','close','confirm','verified','retired','expired'].includes(status)) continue
    await (options.pause ?? wait)(['quoted','abandoned-pending','booked'].includes(status) ? 2500 : 500)
  }
}

export async function abandon(input: Context, options: Options) {
  const ctx = {...input,abandon:true as const}
  const rows = await inspect(ctx,options.mode !== 'audit')
  await gateSpare(ctx,ctx.db)
  const budget = await limits(ctx,ctx.db,rows[2]?.principal || options.mode === 'audit' ? 0n : pitch)
  const states = rows.map(row => row.state)
  if (!rows.length) await preflight(ctx)
  if (options.mode === 'plan') return {status:'planned',states,budget}
  if (options.mode === 'apply') for (const phase of phases)
    if (!await drive(ctx,phase,options)) return {status:'paused',phase}
  const all = await inspect(ctx,false)
  requireSafe(all.length === 3,'INCOMPLETE_F28')
  const quote = await quoteProof(ctx,all[0].run)
  const pending = await verifyRun(ctx,all[1].run,'pending',false)
  const committed = await verifyRun(ctx,all[2].run,'committed',false)
  const hashes = [...pending.hashes,...committed.hashes]
  requireSafe(new Set(hashes).size === 37 && new Set(all.map(r => r.game)).size === 3 &&
    all[1].started >= quote.expired && all[2].started >= new Date(pending.deadline),'NON_DISTINCT_RUNS')
  await preflight(ctx)
  return {status:'completed',quote,pending:{...pending,hashes:digest(encode(pending.hashes))},
    committed:{...committed,hashes:digest(encode(committed.hashes))},distinct:hashes.length,
    budget:await limits(ctx,ctx.db,0n)}
}
