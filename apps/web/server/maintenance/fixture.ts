import { display, football } from '@quorate/domain'
import type { Command } from '../../lib/testnet.ts'
import { Problem } from '../payments/booking.ts'
import { players } from '../payments/config.ts'
import { apply } from '../payments/engine.ts'
import { eligible, seats } from '../payments/engine-model.ts'
import { latest, type RecordGame } from '../payments/journal.ts'
import { service } from '../payments/service.ts'
import { load, operating, revise } from '../payments/store.ts'
import { fresh } from '../payments/work.ts'
import { type Context, now, requireSafe, revisionKey, type Scenario } from './authority.ts'
import { terminal } from './business.ts'
import { freeze, rehearsalGrant, snapshot } from './evidence.ts'
import { log } from './schema.ts'

type Decision = { actor: string; command: Command }
function choose(g: RecordGame, kind: Scenario, at: number): Decision | undefined {
  const e = g.engine
  const {id,version} = g
  const growth = kind === 'B'
  const count = growth ? 8 : kind === 'A0' ? 9 : 10
  if (g.inventory?.status === 'pending') return {
    actor:'V',command:{action:'grant',id,version,calendarReference:`Team-${id}`,attested:true},
  }
  requireSafe(g.inventory?.calendarReference === `Team-${id}`, 'CALENDAR_CHANGED')
  if (e.state === 'open' || (growth && e.state === 'booked')) {
    const roster = players.slice(0,e.state === 'open' ? count : 10)
    const members = new Set(e.players.map(player => player.id))
    const index = roster.findIndex(actor => !members.has(actor))
    if (index >= 0) {
      const limit = display(football[index < (growth ? 8 : 7) ? 2 : 0].share)
      return {actor:roster[index],command:{action:'join',id,version,limit}}
    }
    if (e.state === 'open' && eligible(e).length === count &&
      e.legs.every(leg => leg.status === 'held' && fresh(g,leg,at)))
      return {actor:'P01',command:{action:'close',id,version}}
    if (growth && e.state === 'booked') {
      const claim = e.legs.find(l => l.kind === 'refund' && l.status === 'new' && !latest(g,l))
      if (claim) return {actor:claim.player,command:{action:'claim',id,version}}
    }
  }
  if (e.state === 'funded' || (growth && e.state === 'admission-funded'))
    return {actor:'V',command:{action:'confirm',id,version}}
}

function complete(g: RecordGame) {
  const e = g.engine
  return e.state === 'booked' && !e.expired && !e.batch && !g.lease && seats(e).length === 10 &&
    e.legs.every(l => l.status === 'paid' || (l.kind === 'hold' && l.status === 'released'))
}

export async function advance(ctx: Context, run: string, game: string, kind: Scenario) {
  const {pool} = rehearsalGrant(ctx)
  const {db,p} = ctx
  requireSafe(await operating(db,pool),'PAYMENT_WORKER_STALE')
  const [row] = await db`SELECT r.state FROM q_demo_runs r JOIN q_demo_pools p ON p.pool=r.pool
    WHERE r.run=${run} AND r.pool=${pool} AND r.game=${game} AND r.scenario=${kind}
    AND r.grant_hash=${revisionKey(ctx)} AND p.grant_hash=r.grant_hash AND NOT p.stopped`
  requireSafe(row?.state === 'active','RUN_NOT_ACTIVE')
  const [g] = await load(db,p,game)
  const e = g?.engine
  requireSafe(g?.inventory?.practice && !['cancelled','rejected','recovering'].includes(e.state) &&
    (e.state !== 'unfilled' || kind === 'A0'), 'UNEXPECTED_BUSINESS_STATE')
  if (g.lease) return 'waiting'
  if (g.inventory.status === 'pending') await snapshot(ctx,run,'before')
  if (complete(g)) {
    await revise(db,pool,game,'worker','practice-admissions-closed',async (current,tx) => {
      requireSafe(complete(current) && current.inventory?.practice && current.inventory.status === 'booked',
        'PRACTICE_INCOMPLETE')
      apply(current.engine,{type:'expire'})
      await log(tx,run,'admissions-closed',game)
    })
    return 'admissions-closed'
  }
  if (terminal(g,now(ctx),true)) {
    await freeze(ctx,run)
    return 'finished'
  }
  const action = choose(g,kind,now(ctx))
  if (!action) return 'waiting'
  try {
    await service(db,p,action.actor,game,action.command)
    return action.command.action
  } catch (err) {
    if (err instanceof Problem && (await load(db,p,game))[0]?.version !== g.version) return 'waiting'
    throw err
  }
}
