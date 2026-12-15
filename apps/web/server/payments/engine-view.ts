import {
  bundle, canDecide, candidates, canJoin, canLeave, eligible, type Engine, type Leg, type Player, quote, rates, seats,
} from './engine-model.ts'

function personal(engine: Engine, player: Player | undefined, holds: Leg[], owed: bigint, received: bigint) {
  if (!player) return 'Not joined'
  if (holds.some(leg => leg.status === 'unknown')) return 'Checking your payment'
  if (holds.some(leg => leg.decision === 'cancel' && leg.status !== 'released' && leg.status !== 'paid')) {
    return 'Release pending'
  }
  if (owed) return 'Refund due'
  if (player.basis) return received ? 'Refund received' : 'Place booked'
  if (!player.active) {
    if (received) return 'Repaid'
    return holds.some(leg => leg.verified) ? 'Hold released' : 'No charge'
  }
  if (engine.state === 'booked' || (engine.replacement && !holds.length)) return 'Waiting for one more player'
  if (engine.state === 'recovering') return 'Checking the final payments'
  if (canDecide(engine)) return 'Waiting for venue confirmation'
  if (holds.every(leg => leg.status === 'held' && leg.decision === 'hold')) return engine.exactEight ? 'Share held' : 'Limit held'
  if (holds.some(leg => leg.decision === 'settle')) return 'Collecting your share'
  return engine.exactEight ? 'Reserving your share' : 'Reserving your limit'
}

function funds(legs: Leg[]) {
  let held = 0n
  let paid = 0n
  let released = 0n
  let owed = 0n
  let received = 0n
  for (const leg of legs) {
    if (leg.kind !== 'hold') {
      if (leg.status === 'paid') received += leg.amount
      else owed += leg.amount
    } else if (leg.status === 'paid') paid += leg.amount
    else if (leg.status === 'released') {
      if (leg.verified) released += leg.amount
    } else if (leg.status === 'held') held += leg.amount
  }
  return { held, paid, released, owed, received }
}

export function projection(engine: Engine, playerId: string) {
  const player = engine.players.find(item => item.id === playerId)
  const legs = engine.legs.filter(leg => leg.player === playerId)
  const money = funds(legs)
  const holds = player ? bundle(engine, player) : []
  const confirmed = seats(engine)
  const applicants = candidates(engine)
  const open = engine.state === 'open'
  const booked = engine.state === 'booked'
  const count = open ? eligible(engine).length : confirmed.length || applicants.length
  const price = open ? quote(engine)?.share ?? null : confirmed[0]?.basis ?? engine.batch?.share ?? null
  const next = rates(engine).find(rate => rate.size === confirmed.length + applicants.length + 1)
  return {
    count, price,
    pendingCount: open ? applicants.length - count : confirmed.length && !engine.replacement ? applicants.length : 0,
    nextPrice: booked && !engine.expired && !engine.replacement ? next?.share ?? null : null,
    canJoin: canJoin(engine, playerId),
    canLeave: canLeave(engine, player),
    canClose: open,
    canCancel: open || booked,
    canConfirm: canDecide(engine),
    canReject: canDecide(engine),
    limit: player?.limit ?? null,
    status: personal(engine, player, holds, money.owed, money.received),
    ...money,
  }
}
