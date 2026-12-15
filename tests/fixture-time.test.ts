import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fromLondonInput, toLondonInput } from '../apps/web/lib/fixture-time.ts'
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
