import assert from 'node:assert/strict'
import { test } from 'node:test'
import { players } from '../apps/web/server/payments/config.ts'
import { apply, createEngine, type Leg } from '../apps/web/server/payments/engine.ts'
import { football, pitch } from '../packages/domain/booking.ts'

test('F04 local simulation · ceilings of 9 for eight and 7.20 for two create 26 holds and release 16', () => {
  const engine = createEngine()
  for (const [i, player] of players.entries()) {
    apply(engine, { type: 'join', player, limit: football[i < 8 ? 2 : 0].share })
  }
  const sum = (legs: Leg[]) => legs.reduce((total, leg) => total + leg.amount, 0n)
  assert.equal(engine.legs.length, 26)
  assert.equal(sum(engine.legs), 8_640_000_000n)
  for (const leg of engine.legs) leg.status = 'held'
  apply(engine, { type: 'close' })
  const selected = engine.legs.filter(leg => leg.decision === 'settle')
  const unused = engine.legs.filter(leg => leg.decision === 'cancel')
  assert.equal(selected.length, 10)
  assert.equal(sum(selected), pitch)
  assert.equal(unused.length, 16)
  assert.equal(sum(unused), 1_440_000_000n)
  for (const leg of selected) leg.status = 'paid'
  for (const leg of unused) leg.status = 'released'
  apply(engine, { type: 'sync' })
  apply(engine, { type: 'confirm' })
  assert.equal(engine.state, 'booked')
  assert(engine.players.every(player => player.basis === football[0].share))
})
