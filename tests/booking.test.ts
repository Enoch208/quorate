import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  display,
  expand,
  football,
  game,
  join,
  paidGame,
  pitch,
  plan,
  schedule,
  unit,
  waiting,
} from '../packages/domain/booking.ts'

test('a full group can afford the equal share', () => {
  assert.equal(waiting.match, undefined)
  assert.deepEqual(
    waiting.options.map((o) => o.eligible),
    [9, 7, 7],
  )
  assert.equal(display(waiting.released), '77.40')
  assert.equal(waiting.collected, 0n)
  assert.equal(display(game.share), '7.20')
  assert.equal(game.capacity, 10)
  assert.equal(display(join(game.share).released), '12.60')
})

test('choosing a higher limit never increases the ten-player price', () => {
  for (const rate of football) {
    const booking = join(rate.share)
    assert.equal(booking.match?.share, game.share)
    assert.equal(booking.collected, pitch)
    assert.equal(booking.reserved - booking.released, pitch)
    assert.equal(booking.released - waiting.reserved + pitch, rate.share)
  }
})

test('two arrivals fund eight equal returns on the separate paid game', () => {
  assert.equal(display(paidGame.before.share), '9.00')
  assert.equal(display(paidGame.gross), '86.40')
  assert.equal(display(paidGame.credit), '1.80')
  assert.equal(display(paidGame.returned), '14.40')
  assert.equal(paidGame.gross - paidGame.returned, pitch)
  assert.equal(paidGame.after.share, game.share)
})

test('the same split works for a group class', () => {
  const rates = schedule(60n * unit, [6, 5, 4])
  const original = [15n, 15n, 15n, 12n, 12n].map((cap) => cap * unit)
  assert.equal(plan(original, rates).match?.share, 12n * unit)
  assert.equal(expand(original, [10n * unit], rates).credit, 2n * unit)
})

test('invalid limits, malformed tiers and unpaid expansions are rejected', () => {
  assert.throws(() => join(1n))
  assert.throws(() => schedule(1n, [3, 2]))
  assert.throws(() => schedule(pitch, [9, 9]))
  assert.throws(() => plan([0n]))
  assert.throws(() => plan(Array(11).fill(unit)))
  assert.throws(() => expand(Array(8).fill(9n * unit), [game.share]))
  assert.equal(display(1n), '0.00000001')
  assert.equal(display(0n), '0.00')
})
