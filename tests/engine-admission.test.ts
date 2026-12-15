import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { apply, createEngine, type Engine, projection } from '../apps/web/server/payments/engine.ts'
import { football, pitch } from '../packages/domain/booking.ts'

const [low, middle, high] = football.map(rate => rate.share)
const claims = (engine: Engine) => engine.legs.filter(leg => leg.kind !== 'hold')
const join = (engine: Engine, player: string, limit: bigint) => apply(engine, { type: 'join', player, limit })
const sync = (engine: Engine) => apply(engine, { type: 'sync' })

function collect(engine: Engine) {
  for (const leg of engine.legs) {
    if (leg.kind === 'hold' && leg.status === 'new') leg.status = 'held'
  }
  sync(engine)
  if (engine.state === 'open') apply(engine, { type: 'close' })
  for (const leg of engine.legs) {
    if (leg.kind === 'hold' && leg.status === 'held') {
      leg.dispatched = true
      leg.status = 'paid'
    }
  }
  sync(engine)
}

function eight() {
  const engine = createEngine()
  for (let i = 0; i < 8; i++) join(engine, String(i), high)
  collect(engine)
  apply(engine, { type: 'confirm' })
  return engine
}

function accounting(engine: Engine, target: bigint) {
  const views = engine.players.map(player => projection(engine, player.id))
  assert.equal(views.reduce((amount, view) => amount + view.paid - view.received - view.owed, 0n), target)
  assert.equal(engine.players.reduce((amount, player) => amount + player.basis, 0n), target)
  assert.equal(new Set(engine.legs.map(leg => leg.id)).size, engine.legs.length)
}

test('a lower price waits without holding funds and a confirmed pair funds eight separate claims', () => {
  const engine = eight()
  join(engine, '8', low)
  assert.equal(projection(engine, '8').canLeave, true)
  assert.equal(projection(engine, '9').nextPrice, low)
  assert.equal(engine.legs.length, 24)
  join(engine, '9', low)
  assert.equal(engine.state, 'admitting')
  assert.equal(engine.legs.length, 26)
  engine.legs[24].status = 'held'
  sync(engine)
  assert.equal(engine.legs[24].decision, 'hold')
  assert.equal(projection(engine, '8').canLeave, false)
  collect(engine)
  assert.equal(engine.state, 'admission-funded')
  assert.equal(projection(engine, '0').count, 8)
  assert.equal(claims(engine).length, 0)
  apply(engine, { type: 'confirm' })
  assert.equal(projection(engine, '0').count, 10)
  assert.equal(claims(engine).length, 8)
  assert.ok(claims(engine).every(leg => leg.amount === high - low && leg.kind === 'refund'))
  assert.equal(projection(engine, '8').paid, low)
  assert.throws(() => join(engine, '10', low))
  accounting(engine, pitch)
  for (const leg of claims(engine).slice(0, 3)) leg.status = 'paid'
  claims(engine)[3].status = 'unknown'
  sync(engine)
  const replay = structuredClone(engine)
  assert.equal(projection(replay, '3').owed, high - low)
  claims(replay)[3].status = 'released'
  sync(replay)
  assert.equal(projection(replay, '3').owed, high - low)
  for (const leg of claims(replay).slice(3)) leg.status = 'paid'
  sync(replay)
  sync(replay)
  assert.equal(projection(replay, '3').received, high - low)
  assert.equal(projection(replay, '3').owed, 0n)
  assert.equal(claims(replay).length, 8)
  accounting(replay, pitch)
})

test('sequential arrivals preserve earlier claims and cancellation adds only the remaining seat bases', () => {
  const engine = eight()
  join(engine, '8', middle)
  collect(engine)
  apply(engine, { type: 'confirm' })
  assert.equal(projection(engine, '8').paid, middle)
  claims(engine)[0].status = 'paid'
  sync(engine)
  join(engine, '9', low)
  collect(engine)
  apply(engine, { type: 'confirm' })
  assert.equal(projection(engine, '0').received, high - middle)
  assert.equal(projection(engine, '0').owed, middle - low)
  assert.equal(projection(engine, '1').owed, high - low)
  assert.equal(projection(engine, '8').owed, middle - low)
  assert.equal(projection(engine, '9').owed, 0n)
  assert.equal(claims(engine).length, 17)
  accounting(engine, pitch)
  apply(engine, { type: 'cancel' })
  assert.equal(projection(engine, '0').owed, middle)
  assert.equal(projection(engine, '1').owed, high)
  assert.equal(projection(engine, '8').owed, middle)
  assert.equal(projection(engine, '9').owed, low)
  assert.throws(() => apply(engine, { type: 'cancel' }))
  accounting(engine, 0n)
})

test('failed late payment and venue refusal leave the original seats and compensate only the newcomers', () => {
  const engine = eight()
  join(engine, '8', low)
  join(engine, '9', low)
  const denied = structuredClone(engine)
  collect(denied)
  apply(denied, { type: 'reject' })
  assert.equal(claims(denied).length, 2)
  assert.equal(projection(denied, '0').price, high)
  accounting(denied, pitch)
  for (const leg of engine.legs.slice(-2)) leg.status = 'held'
  sync(engine)
  for (const leg of engine.legs.slice(-2)) leg.dispatched = true
  engine.legs[24].status = 'paid'
  engine.legs[25].status = 'unknown'
  sync(engine)
  assert.equal(engine.state, 'admitting')
  assert.deepEqual(claims(engine), [])
  engine.legs[25].status = 'released'
  sync(engine)
  assert.equal(engine.state, 'booked')
  assert.equal(projection(engine, '0').count, 8)
  assert.equal(projection(engine, '0').owed, 0n)
  assert.equal(projection(engine, '8').owed, low)
  assert.equal(projection(engine, '9').owed, 0n)
  assert.equal(claims(engine)[0].kind, 'compensation')
  accounting(engine, pitch)
})

test('a late applicant can withdraw and retry until the admission deadline', () => {
  const engine = eight()
  join(engine, '8', low)
  apply(engine, { type: 'leave', player: '8' })
  assert.equal(projection(engine, '8').canJoin, true)
  join(engine, '8', low)
  apply(engine, { type: 'expire' })
  apply(engine, { type: 'expire' })
  assert.equal(projection(engine, '8').canLeave, false)
  assert.equal(projection(engine, '9').canJoin, false)
  assert.equal(engine.legs.length, 24)
  accounting(engine, pitch)
})

test('one unsafe late hold cancels both reservations without settling the other one', () => {
  const engine = eight()
  join(engine, '8', low)
  join(engine, '9', low)
  for (const leg of engine.legs.slice(-2)) leg.status = 'held'
  engine.legs[24].decision = 'cancel'
  sync(engine)
  assert.equal(engine.state, 'booked')
  assert.equal(projection(engine, '0').count, 8)
  assert.ok(engine.legs.slice(-2).every(leg => leg.decision === 'cancel'))
  assert.equal(claims(engine).length, 0)
  accounting(engine, pitch)
})
