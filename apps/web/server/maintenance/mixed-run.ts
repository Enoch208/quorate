import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { display } from '@quorate/domain'
import type { Command } from '../../lib/testnet.ts'
import { createGame, Problem } from '../payments/booking.ts'
import { digest } from '../payments/config.ts'
import { eligible } from '../payments/engine-model.ts'
import { decode, encode, latest, type RecordGame } from '../payments/journal.ts'
import { service } from '../payments/service.ts'
import { operating, publish } from '../payments/store.ts'
import { fresh } from '../payments/work.ts'
import {
  authorise, canary, type Context, fingerprint, now, requireSafe, revisionKey,
} from './authority.ts'
import { terminal } from './business.ts'
import { checkTicket, independentPosition, mixedGrant, share, type Ticket } from './mixed-authority.ts'
import { reconcile } from './mixed-evidence.ts'
import { reservePool } from './pool.ts'
import { fixture, log } from './schema.ts'

type Position = Awaited<ReturnType<typeof independentPosition>>
export type Bound = { run:string; state:string; g:RecordGame; before:Position }
const booking = 'F29-booking'

async function find(ctx:Context, ticket:Ticket) {
  const m = mixedGrant(ctx)
  const request = checkTicket(ctx,ticket)
  const [row] = await ctx.db`SELECT r.*,p.authority,p.stopped,p.grant_hash AS current_hash,g.data,
    (SELECT detail FROM q_demo_journal j WHERE j.run=r.run AND j.event=${booking}) AS detail
    FROM q_demo_runs r JOIN q_demo_pools p ON p.pool=r.pool
    LEFT JOIN q_games g ON g.id=r.game AND g.pool=r.pool
    WHERE r.pool=${m.pool} AND request=${request}`
  if (!row) return
  requireSafe(!row.stopped && row.scenario === 'A' && row.authority === fingerprint(ctx) &&
    row.grant_hash === revisionKey(ctx) && row.current_hash === row.grant_hash && row.manifest === encode(ctx.grant),
  'F29_GRANT_CHANGED')
  requireSafe(row.data && ['active','sealed','retired'].includes(row.state),'F29_RUN_FENCED')
  const g = decode(row.data)
  requireSafe(row.fixture === fixture(g) && g.id === row.game && g.owner === 'P01' && g.pool === m.pool &&
    isDeepStrictEqual(g.slot,ctx.p.slot) && g.inventory?.resource === m.resource && g.inventory.practice &&
    !g.engine.combine && !g.engine.replacement && !g.engine.transfers?.length, 'F29_FIXTURE_CHANGED')
  const signed = row.detail && JSON.parse(row.detail)
  requireSafe(signed?.before && isDeepStrictEqual(signed.ticket,ticket),'F29_MISSING_APPROVAL')
  const bound:Bound = {run:row.run,state:row.state,g,before:signed.before}
  return bound
}

async function begin(ctx:Context, ticket:Ticket) {
  const m = mixedGrant(ctx)
  const request = checkTicket(ctx,ticket)
  const { p,db } = ctx
  requireSafe(p.slot && Date.parse(p.slot.deadline)-now(ctx)<7200000 &&
    m.validUntil > Date.parse(p.slot.startsAt) + 300_000,'F29_BOOKING_WINDOW')
  const before = await independentPosition(ctx)
  await ctx.port.ready('P10','V',share)
  const [shared] = await db`SELECT identity FROM q_demo_bindings WHERE identity IN
    (${p.nodes.P10.key},${before.channelId},${before.outpoint}) LIMIT 1`
  requireSafe(!shared,'F29_P10_ALREADY_MANAGED')
  const g = createGame(p,'P01')
  const lease = await reservePool(ctx,request,'A',g)
  requireSafe(lease.token,'F29_QUOTE_CHANGED')
  await db.begin(async tx => {
    const [quote] = await tx`SELECT run FROM q_demo_runs WHERE run=${lease.run} AND game=${g.id}
      AND state='quoted' AND grant_hash=${revisionKey(ctx)} AND until_at>clock_timestamp() FOR UPDATE`
    requireSafe(quote,'F29_QUOTE_CHANGED')
    await log(tx,lease.run,booking,encode({ticket,before}))
  })
  requireSafe(await publish(db,g,p,undefined,lease),'F29_SLOT_UNAVAILABLE')
}

function choose(ticket:Ticket, g: RecordGame, at:number, mode:string):
  {actor:string;command:Command}|{status:string} {
  const {id, version, engine:e} = g
  const reference = 'Team-' + id
  if (g.inventory?.status==='pending') {
    requireSafe(mode==='prepare','F29_PREPARE_FIRST')
    return { actor:'V', command:{action:'grant',id,version,calendarReference:reference,attested:true} }
  }
  requireSafe(g.inventory?.calendarReference === reference,'F29_CALENDAR_CHANGED')
  if (e.state === 'booked') return {status:terminal(g,at) ? 'terminal' : 'admissions-open'}
  requireSafe(['open','settling','funded'].includes(e.state),'F29_REVIEW_ORIGINAL_RUN')
  for (const {actor,limit} of ticket.terms.roster) {
    const player = e.players.find(p=>p.id===actor)
    if (!player) {
      requireSafe(mode==='prepare' && e.state==='open' && !e.legs.some(l=>l.player===actor),'F29_INCOMPLETE_ROSTER')
      return {actor,command:{action:'join',version,id,limit}}
    }
    requireSafe(display(player.limit)===limit && player.holds.length>0,'F29_CHANGED_TEAM')
  }
  if (mode==='prepare' || !e.players.some(p=>p.id==='P10')) return {status:'awaiting-independent-player'}
  const legs = e.legs.filter(l=>l.player==='P10')
  requireSafe(legs.length===1 && legs[0].kind==='hold' && legs[0].amount===share,'F29_INDEPENDENT_HOLD')
  const a = latest(g,legs[0])
  requireSafe(a?.approval,'F29_INDEPENDENT_APPROVAL')
  if (a.approval.status !== 'approved') return {status:'wallet-'+a.approval.status}
  if (e.state==='open') {
    if (eligible(e).length !== 10 || !e.legs.every(l=>fresh(g,l,at) && l.status==='held')) return {status:'waiting'}
    return {actor:'P01',command:{action:'close',id,version}}
  }
  if (e.state==='funded') return {actor:'V',command:{action:'confirm',id,version}}
  return {status:'waiting'}
}

export async function mixed(ctx: Context, ticket: Ticket, mode: string) {
  requireSafe(['prepare','advance','plan','recycle','audit'].includes(mode),'F29_ARGUMENTS')
  checkTicket(ctx,ticket)
  await canary(ctx)
  const {db,p} = ctx
  if (mode === 'prepare' && !await find(ctx,ticket)) await begin(ctx,ticket)
  const end = Date.now()+60_000
  for (;;) {
    const bound = await find(ctx,ticket)
    if (!bound) {
      requireSafe(mode==='plan','F29_NO_RUN')
      return {status:'not-started'}
    }
    const {g,run,state} = bound
    const details = {run, game:g.id, deadline:g.slot.deadline, kickoff:g.slot.startsAt, state:g.engine.state}
    if (['plan','recycle','audit'].includes(mode)) {
      if (mode==='plan' && !terminal(g,now(ctx))) return {...details,status:'not-terminal'}
      return {...details,...await reconcile(ctx,bound,mode)}
    }
    requireSafe(state==='active' && await operating(db,p.pool),'F29_WORKER_OR_RUN_UNAVAILABLE')
    const next = g.lease ? {status:'waiting'} : choose(ticket,g,now(ctx),mode)
    if ('status' in next) {
      if (next.status !== 'waiting' || Date.now() >= end)
        return {...details,status:next.status,ready:eligible(g.engine).length}
      await wait(250)
      continue
    }
    requireSafe(next.actor !== 'P10' && (next.actor==='V' ||
      authorise(ctx).channels.some(c=>c.actor===next.actor)),'F29_MANUAL_APPROVAL_REQUIRED')
    try {
      await service(db,p,next.actor,g.id,next.command)
    } catch (error) {
      if (!(error instanceof Problem) || Date.now()>=end || (await find(ctx,ticket))?.g.version === g.version)
        throw error
    }
  }
}
