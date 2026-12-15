import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Evidence } from '../apps/web/lib/support.ts'
import { createGame } from '../apps/web/server/payments/booking.ts'
import { apply } from '../apps/web/server/payments/engine.ts'
import { actions, evidence, redact } from '../apps/web/server/payments/support-evidence.ts'
import { phoneSupport, validate } from '../apps/web/server/payments/support-input.ts'
import { profile } from './wallet-fixture.ts'

const game = 'a'.repeat(48)
const request = { operation: 'open', line: 'leg-4', issue: 'missing' }
const command = { action: 'support', version: 4, game, request }
const reference = 'Q-ABCD123456781234'

test('an unobserved attempt counts as no charge only once the original transfer is verified inactive', () => {
  const g = createGame(profile(), 'P01')
  apply(g.engine, { type: 'join', player: 'P02', limit: 720000000n })
  const leg = g.engine.legs[0]
  leg.status = 'released'
  g.attempts.push({
    leg: leg.id, hash: '', secret: '', signed: '', stage: 'done', next: 0, sent: true, unobserved: true,
    evidence: { status: 'unknown', sender: 'Missing', receiver: 'Expired', fee: 0n },
  })
  assert.equal(evidence(g, leg, []).state, 'Checking')
  const observed = g.attempts[0].evidence
  assert.ok(observed)
  observed.inactive = true
  assert.equal(evidence(g, leg, []).state, 'No charge')
  leg.verified = true
  assert.equal(evidence(g, leg, []).state, 'Checking')
})

test('only a scoped payment and enumerated issue are accepted on a phone', () => {
  assert.deepEqual(phoneSupport(command, game), command)
  assert.throws(() => phoneSupport(command, 'b'.repeat(48)))
  assert.throws(() => phoneSupport({ ...command, actor: 'V' }, game))
  for (const item of [
    { ...request, message: 'arbitrary text' }, { ...request, issue: '__proto__' }, { ...request, issue: 1 },
    { ...request, line: 'leg-0' }, { ...request, appeal: {} }, { ...request, amount: '0' },
    { operation: 'respond', reference, revision: 1, reply: 'reviewing' },
  ]) assert.throws(() => phoneSupport({ ...command, request: item }, game))
})

test('support staff cannot write a payment outcome or destination into a reply', () => {
  const response = { operation: 'respond', reference, revision: 1, reply: 'venue' }
  assert.doesNotThrow(() => validate({ ...command, request: response }))
  for (const item of [
    { ...response, reply: 'paid' }, { ...response, reply: 'toString' }, { ...response, destination: 'another wallet' },
    { ...response, revision: -1 }, { ...response, reference: 'other' },
  ]) assert.throws(() => validate({ ...command, request: item }))
})

test('a hold release, a refund and a recorded charge cannot be substituted for each other', () => {
  const evidence: Evidence = {
    amount: '0.80', line: 'leg-2', kind: 'Hold', state: 'Released', calendar: 'leased', booking: 'booked',
  }
  assert.equal(redact(evidence, true).amount, undefined)
  assert.equal(redact(evidence, false).amount, '0.80')
  assert.deepEqual(actions('reviewing', 'missing', evidence), ['venue', 'released'])
  assert.deepEqual(actions('reviewing', 'amount', evidence), ['venue'])
  assert.deepEqual(actions('reviewing', 'missing', { ...evidence, state: 'Paid' }), ['venue', 'collected'])
  assert.deepEqual(actions('reviewing', 'missing', { ...evidence, kind: 'Refund', state: 'Received' }), ['venue', 'returned'])
  assert.deepEqual(actions('reviewing', 'cancelled', { ...evidence, state: 'Checking' }), ['venue'])
  assert.deepEqual(actions('released', 'cancelled', evidence), [])
})
