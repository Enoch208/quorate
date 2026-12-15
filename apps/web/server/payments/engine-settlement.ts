import { expand } from '@quorate/domain'
import { completeReplacement, restoreReplacement } from './engine-replacement.ts'
import {
  add, bundle, cancelHolds, candidates, type Engine, type Leg, rates, seats, terminal,
} from './engine-model.ts'

function seal(legs: Leg[], share: bigint) {
  let remaining = share
  for (const leg of legs) {
    if (leg.status !== 'held' || leg.decision !== 'hold' || (remaining > 0n && remaining < leg.amount)) {
      throw new Error('A complete hold is required for this share.')
    }
    leg.decision = remaining > 0n ? 'settle' : 'cancel'
    if (remaining > 0n) remaining -= leg.amount
  }
  if (remaining) throw new Error('The reserved amount does not cover this share.')
}

export function decide(engine: Engine) {
  if (!engine.batch) throw new Error('No group has been selected.')
  for (const player of candidates(engine)) seal(bundle(engine, player), engine.batch.share)
}

function ready(legs: Leg[], share: bigint) {
  const needed = legs.filter(leg => leg.decision === 'settle')
  return needed.every(leg => leg.status === 'paid')
    && needed.reduce((sum, leg) => sum + leg.amount, 0n) === share
    && legs.every(leg => leg.decision === 'settle' || leg.status !== 'paid')
}

export function confirm(engine: Engine) {
  const { batch } = engine
  const entering = candidates(engine)
  if (engine.exactEight && (!batch || batch.late || engine.replacement || batch.share !== rates(engine)[0].share ||
    entering.length !== rates(engine)[0].size || entering.some(player => player.holds.length !== 1)))
    throw new Error('Eight verified shares are required for this reservation.')
  if (engine.reduced && (!batch || batch.share !== rates(engine)[0].share ||
    (batch.late ? !engine.replacement : entering.length !== rates(engine)[0].size)))
    throw new Error('Check the discounted roster before confirmation.')
  if (!batch || !entering.length || !entering.every(player => ready(bundle(engine, player), batch.share))) {
    throw new Error('Wait for all required payments to be verified.')
  }
  const previous = seats(engine)
  if (engine.replacement) {
    completeReplacement(engine, entering, batch.share)
  } else if (batch.late) {
    const growth = expand(previous.map(player => player.basis), entering.map(player => player.limit), rates(engine))
    if (growth.after.share !== batch.share) throw new Error('The late entry price no longer matches.')
    for (const player of previous) {
      add(engine, player.id, 'refund', growth.credit)
      player.basis = batch.share
    }
  }
  for (const player of entering) {
    player.basis = batch.share
    player.active = false
    for (const leg of bundle(engine, player)) {
      if (leg.status === 'paid') leg.allocated = true
    }
  }
  engine.state = 'booked'
  engine.batch = null
}

function recover(engine: Engine) {
  const entering = candidates(engine)
  const legs = entering.flatMap(player => bundle(engine, player))
  for (const leg of legs) {
    if (leg.decision === 'hold') leg.decision = 'cancel'
    if (leg.decision === 'settle' && leg.status === 'held' && !leg.dispatched) {
      leg.originalDecision = 'settle'
      leg.decision = 'cancel'
    }
  }
  if (legs.some(leg => (engine.replacement || leg.decision === 'settle') && !terminal(leg))) return
  for (const player of entering) player.active = false
  if (engine.expired) {
    for (const player of engine.players) if (!player.holds.length) player.active = false
  }
  engine.state = engine.batch?.late ? 'booked' : 'rejected'
  engine.batch = null
  restoreReplacement(engine, Date.now())
}

function reconcile(engine: Engine) {
  const { batch } = engine
  if (!batch) return
  const players = candidates(engine)
  const legs = players.flatMap(player => bundle(engine, player))
  const impossible = legs.some(leg =>
    (batch.late && leg.decision === 'cancel') ||
    (leg.decision !== 'cancel' && leg.status === 'released') || (leg.decision !== 'settle' && leg.status === 'paid'))
  if (impossible || engine.state === 'recovering') {
    engine.state = 'recovering'
    recover(engine)
    return
  }
  if (legs.some(leg => leg.decision === 'hold') && legs.every(leg => leg.status === 'held')) decide(engine)
  const funded = players.every(player => ready(bundle(engine, player), batch.share))
  engine.state = batch.late ? (funded ? 'admission-funded' : 'admitting') : (funded ? 'funded' : 'settling')
}

function compensate(engine: Engine) {
  const pending = new Set(candidates(engine).flatMap(player => player.holds))
  const owing = new Map<string, bigint>()
  for (const leg of engine.legs) {
    if (leg.kind !== 'hold' || leg.status !== 'paid' || leg.allocated || pending.has(leg.id)) continue
    owing.set(leg.player, (owing.get(leg.player) ?? 0n) + leg.amount)
    leg.allocated = true
  }
  for (const [id, amount] of owing) add(engine, id, 'compensation', amount)
}

export function sync(engine: Engine) {
  for (const leg of engine.legs) {
    if (leg.kind === 'hold' && leg.status === 'held') leg.verified = true
  }
  if (engine.state === 'open') {
    for (const player of candidates(engine)) {
      if (bundle(engine, player).some(leg => terminal(leg) || leg.decision === 'cancel')) cancelHolds(engine, player)
    }
  }
  reconcile(engine)
  compensate(engine)
}
