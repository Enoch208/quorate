import { expand, plan } from '@quorate/domain'
import {
  type Action, add, canDecide, cancelHolds, candidates, canJoin, canLeave, eligible, type Engine, type Player, quote, rates, seats,
} from './engine-model.ts'
import { confirm, decide, sync } from './engine-settlement.ts'
import { closeReplacements } from './engine-replacement.ts'

export type { Action, Engine, Leg, Player } from './engine-model.ts'
export { projection } from './engine-view.ts'

export function createEngine(): Engine {
  return { state: 'open', legs: [], players: [], batch: null, expired: false }
}

function reserve(engine: Engine, player: Player) {
  let held = 0n
  for (const { share } of rates(engine)) {
    if (share > player.limit) break
    player.holds.push(add(engine, player.id, 'hold', share - held))
    held = share
  }
}

function admit(engine: Engine) {
  const existing = seats(engine).map(player => player.basis)
  const entering = candidates(engine)
  const limits = entering.map(player => player.limit)
  const { match } = plan([...existing, ...limits], rates(engine))
  if (match?.size !== existing.length + entering.length) return
  const { share } = expand(existing, limits, rates(engine)).after
  engine.batch = { late: true, share }
  engine.state = 'admitting'
  for (const player of entering) player.holds.push(add(engine, player.id, 'hold', share))
}

function join(engine: Engine, id: string, limit: bigint) {
  if (!canJoin(engine, id)) throw new Error('There is no place available for this player.')
  if (!rates(engine).some(rate => rate.share === limit)) throw new Error('Choose one of the available price limits.')
  const player: Player = { id, limit, active: true, basis: 0n, holds: [] }
  engine.players = engine.players.filter(item => item.id !== id)
  engine.players.push(player)
  if (engine.state === 'open') reserve(engine, player)
  else admit(engine)
}

function close(engine: Engine) {
  if (engine.state !== 'open') throw new Error('This invitation has already closed.')
  const match = quote(engine)
  const selected = match ? eligible(engine).filter(player => player.limit >= match.share).slice(0, match.size) : []
  for (const player of candidates(engine)) {
    if (!selected.includes(player)) cancelHolds(engine, player)
  }
  if (!match) {
    engine.state = 'unfilled'
    return
  }
  engine.batch = { late: false, share: match.share }
  engine.state = 'settling'
  decide(engine)
}

function cancel(engine: Engine) {
  if (engine.state !== 'open' && engine.state !== 'booked') throw new Error('This booking cannot be cancelled now.')
  for (const player of candidates(engine)) cancelHolds(engine, player)
  for (const player of seats(engine)) {
    add(engine, player.id, 'compensation', player.basis)
    player.basis = 0n
  }
  engine.state = 'cancelled'
  closeReplacements(engine)
}

export function apply(engine: Engine, action: Action): void {
  switch (action.type) {
    case 'join':
      join(engine, action.player, action.limit)
      break
    case 'leave': {
      const player = engine.players.find(item => item.id === action.player)
      if (!player || !canLeave(engine, player)) throw new Error('This place can no longer be withdrawn.')
      cancelHolds(engine, player)
      break
    }
    case 'close':
      close(engine)
      break
    case 'cancel':
      cancel(engine)
      break
    case 'confirm':
    case 'reject':
      if (!canDecide(engine)) throw new Error('Wait for verified payments before the venue decides.')
      if (action.type === 'confirm') confirm(engine)
      else engine.state = 'recovering'
      break
    case 'expire':
      if (engine.state === 'open') close(engine)
      if (engine.replacement?.offer?.accepted) engine.state = 'recovering'
      if (engine.state === 'booked') {
        for (const player of candidates(engine)) cancelHolds(engine, player)
      }
      engine.expired = true
      closeReplacements(engine)
      break
    case 'sync':
      break
    default:
      throw new Error('Choose a valid booking action.')
  }
  sync(engine)
}
