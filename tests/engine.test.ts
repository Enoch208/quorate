import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { apply, createEngine, type Engine, type Leg, projection } from '../apps/web/server/payments/engine.ts'
import { football, pitch } from '../packages/domain/booking.ts'

const [low, middle, high] = football.map(rate => rate.share)
const sum = (legs: Leg[]) => legs.reduce((total, leg) => total + leg.amount, 0n)
const claims = (engine: Engine) => engine.legs.filter(leg => leg.kind !== 'hold')
const sync = (engine: Engine) => apply(engine, { type: 'sync' })
const join = (engine: Engine, player: string, limit: bigint) => apply(engine, { type: 'join', player, limit })

function fund(engine: Engine) {
  for (const leg of engine.legs) {
    if (leg.decision === 'hold' && leg.status === 'new') leg.status = 'held'
  }
  sync(engine)
}

function settle(engine: Engine) {
  for (const leg of engine.legs) {
    if (leg.kind !== 'hold' || leg.status !== 'held') continue
    if (leg.decision === 'settle') {
      leg.dispatched = true
      leg.status = 'paid'
    }
    if (leg.decision === 'cancel') leg.status = 'released'
  }
  sync(engine)
}

function group(number: number) {
  const engine = createEngine()
  for (let i = 0; i < number; i++) join(engine, String(i), high)
  fund(engine)
  return engine
}

function balance(engine: Engine) {
  const total = sum(engine.legs.filter(leg => leg.kind === 'hold' && leg.status === 'paid'))
  const retained = engine.players.reduce((value, player) => value + player.basis, 0n)
  assert.equal(total - sum(claims(engine)), retained)
  assert.equal(new Set(engine.legs.map(leg => leg.id)).size, engine.legs.length)
}

test('the tenth complete bundle lets the venue collect only the base step', () => {
  const engine = group(7)
  assert.deepEqual(engine.legs.slice(0, 3).map(leg => leg.amount), [low, middle - low, high - middle])
  for (const id of ['7', '8']) join(engine, id, low)
  fund(engine)
  assert.equal(projection(engine, '9').price, null)
  assert.equal(engine.legs.length, 23)
  assert.equal(sum(engine.legs), 7_740_000_000n)
  const missed = structuredClone(engine)
  apply(missed, { type: 'close' })
  assert.equal(missed.state, 'unfilled')
  assert.ok(missed.legs.every(leg => leg.decision === 'cancel'))
  assert.equal(projection(missed, '0').released, 0n)
  settle(missed)
  assert.equal(projection(missed, '0').released, high)
  assert.deepEqual(claims(missed), [])

  join(engine, '9', low)
  assert.equal(projection(engine, '9').count, 9)
  fund(engine)
  assert.equal(projection(engine, '9').price, low)
  assert.equal(sum(engine.legs), 8_460_000_000n)
  apply(engine, { type: 'close' })
  assert.equal(engine.state, 'settling')
  assert.throws(() => apply(engine, { type: 'confirm' }))
  assert.throws(() => apply(engine, { type: 'cancel' }))
  assert.equal(engine.legs.filter(leg => leg.decision === 'settle').length, 10)
  assert.equal(engine.legs.filter(leg => leg.decision === 'cancel').length, 14)
  settle(engine)
  assert.equal(engine.state, 'funded')
  assert.equal(sum(engine.legs.filter(leg => leg.status === 'paid')), pitch)
  assert.equal(projection(engine, '0').released, high - low)
  assert.equal(projection(engine, '0').paid, low)
  assert.equal(projection(engine, '0').canConfirm, true)
  apply(engine, { type: 'confirm' })
  assert.equal(engine.state, 'booked')
  assert.equal(projection(engine, '0').canJoin, false)
  assert.throws(() => apply(engine, { type: 'confirm' }))
  assert.deepEqual(claims(engine), [])
  balance(engine)
})

test('partial and ambiguous holds never complete the roster or allow duplicate spending', () => {
  const engine = group(7)
  assert.throws(() => join(engine, '7', 1n))
  join(engine, '7', high)
  assert.throws(() => join(engine, '7', low))
  const bundle = engine.legs.slice(-3)
  bundle[0].status = 'held'
  bundle[1].status = 'unknown'
  sync(engine)
  assert.equal(projection(engine, '7').count, 7)
  assert.equal(projection(engine, '7').held, low)
  const expired = structuredClone(engine)
  apply(expired, { type: 'expire' })
  assert.equal(expired.state, 'unfilled')
  assert.ok(expired.legs.every(leg => leg.decision === 'cancel'))
  apply(engine, { type: 'leave', player: '7' })
  assert.ok(bundle.every(leg => leg.decision === 'cancel'))
  assert.throws(() => join(engine, '7', low))
  for (const leg of bundle) leg.status = 'released'
  sync(engine)
  assert.equal(projection(engine, '7').released, low)
  join(engine, '7', high)
  assert.equal(engine.players.length, 8)
  fund(engine)
  assert.equal(projection(engine, '7').held, high)
  apply(engine, { type: 'cancel' })
  settle(engine)
  assert.equal(engine.state, 'cancelled')
  assert.equal(sum(claims(engine)), 0n)
  balance(engine)
})

test('a failed settlement fences untouched steps and reconciles dispatched ones before compensating', () => {
  const engine = group(8)
  apply(engine, { type: 'close' })
  const [paid, unknown, failed] = engine.legs
  for (const leg of [paid, unknown, failed]) leg.dispatched = true
  paid.status = 'paid'
  unknown.status = 'unknown'
  failed.status = 'released'
  sync(engine)
  assert.equal(engine.state, 'recovering')
  assert.equal(unknown.decision, 'settle')
  assert.equal(failed.decision, 'settle')
  assert.ok(engine.legs.slice(3).every(leg => leg.originalDecision === 'settle' && leg.decision === 'cancel'))
  assert.deepEqual(claims(engine), [])
  assert.throws(() => apply(engine, { type: 'confirm' }))
  const resumed = structuredClone(engine)
  resumed.legs[1].status = 'paid'
  sync(resumed)
  settle(resumed)
  assert.equal(resumed.state, 'rejected')
  assert.equal(projection(resumed, '0').owed, middle)
  assert.equal(projection(resumed, '0').released, high - middle)
  assert.equal(claims(resumed).length, 1)
  assert.equal(claims(resumed)[0].kind, 'compensation')
  balance(resumed)
})

test('a venue refusal creates personal claims only after a fully verified collection', () => {
  const engine = group(8)
  join(engine, '8', low)
  fund(engine)
  apply(engine, { type: 'close' })
  assert.throws(() => apply(engine, { type: 'reject' }))
  settle(engine)
  assert.equal(projection(engine, '8').released, low)
  apply(engine, { type: 'reject' })
  assert.equal(engine.state, 'rejected')
  assert.equal(claims(engine).length, 8)
  assert.equal(projection(engine, '8').owed, 0n)
  assert.equal(projection(engine, '0').owed, high)
  assert.throws(() => apply(engine, { type: 'reject' }))
  balance(engine)
})

test('all 286 roster compositions through ten places settle exact authorised prefixes or release every hold', () => {
  let cases = 0
  for (let full = 0; full <= 10; full++) {
    for (let nine = 0; nine <= 10 - full; nine++) {
      for (let eight = 0; eight <= 10 - full - nine; eight++) {
        const engine = createEngine()
        const limits = [...Array<bigint>(full).fill(low), ...Array<bigint>(nine).fill(middle), ...Array<bigint>(eight).fill(high)]
        for (const [index, limit] of limits.entries()) join(engine, String(index), limit)
        fund(engine)
        apply(engine, { type: 'close' })
        settle(engine)
        const size = limits.length === 10 ? 10 : eight + nine >= 9 ? 9 : eight >= 8 ? 8 : 0
        const share = size ? pitch / BigInt(size) : 0n
        assert.equal(engine.state, size ? 'funded' : 'unfilled')
        if (size) apply(engine, { type: 'confirm' })
        for (const { id, limit } of engine.players) {
          const me = projection(engine, id)
          assert.equal(me.paid, limit >= share ? share : 0n)
          assert.equal(me.paid + me.released, limit)
          assert.equal(me.held + me.owed + me.received, 0n)
        }
        assert.equal(sum(engine.legs.filter(leg => leg.status === 'paid')), size ? pitch : 0n)
        balance(engine)
        cases++
      }
    }
  }
  assert.equal(cases, 286)
})
