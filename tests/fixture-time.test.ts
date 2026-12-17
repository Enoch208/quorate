import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { exampleFixture, fromLondonInput, toLondonInput } from '../apps/web/lib/fixture-time.ts'
import { amount } from '../apps/web/lib/games.ts'

test('London kick-offs round-trip in winter and summer, missing and ambiguous times fail', () => {
  for (const [local, utc] of [
    ['2027-01-16T19:00', '2027-01-16T19:00:00.000Z'],
    ['2027-06-16T19:00', '2027-06-16T18:00:00.000Z'],
  ]) {
    assert.equal(fromLondonInput(local), utc)
    assert.equal(toLondonInput(new Date(utc)), local)
  }
  for (const value of ['2027-03-28T01:30', '2027-10-31T01:30', '2027-02-30T18:10', '']) {
    assert.equal(fromLondonInput(value), '')
  }
})

test('dashboard totals use exact units and reject imprecise or invalid inputs', () => {
  assert.equal(amount('7.20') + amount('0.80'), amount('8.00'))
  assert.equal(amount('0.00000001'), 1n)
  for (const value of ['-1', '2e2', '0.000000001', '', '12,00']) assert.throws(() => amount(value), RangeError)
})

test('Riverside always offers a future Thursday across London midnight, the freeze and clock changes', () => {
  for (const [instant, expected, midnight] of [
    ['2026-12-16T23:59:59Z', 'Thu, 17 Dec 2026', '2026-12-17T00:00Z'],
    ['2026-12-17T00:00:00Z', 'Thu, 24 Dec 2026', '2026-12-18T00:00Z'],
    ['2026-12-18T18:00:00Z', 'Thu, 24 Dec 2026', '2026-12-19T00:00Z'],
    ['2026-12-31T23:59:59Z', 'Thu, 7 Jan 2027', '2027-01-01T00:00Z'],
    ['2027-03-28T00:30:00Z', 'Thu, 1 Apr 2027', '2027-03-28T23:00Z'],
    ['2027-06-16T23:00:00Z', 'Thu, 24 Jun 2027', '2027-06-17T23:00Z'],
    ['2027-10-30T23:30:00Z', 'Thu, 4 Nov 2027', '2027-11-01T00:00Z'],
  ]) {
    const fixture = exampleFixture(new Date(instant))
    const zone = expected.includes('Apr') || expected.includes('Jun') ? 'BST' : 'GMT'
    assert.equal(fixture.kickoff, `${expected} · 19:00–20:00 ${zone}`)
    assert.equal(fixture.deadline, `17:00 ${zone}`)
    assert.equal(fixture.refreshAt, Date.parse(midnight))
  }
})
