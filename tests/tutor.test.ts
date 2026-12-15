import assert from 'node:assert/strict'
import { test } from 'node:test'
import { display, expand, plan, schedule, unit } from '../packages/domain/booking.ts'

test('F25 local simulation · the sixth student funds five returns, leaving the tutor 60.00', t => {
  const fee = 60n * unit
  const rates = schedule(fee, [6, 5, 4])
  const students = [15n, 15n, 15n, 12n, 12n].map(limit => limit * unit)
  const four = plan(students.slice(0, 4), rates)
  assert.equal(four.match, undefined)
  assert.equal(four.collected, 0n)
  const five = plan(students, rates)
  const share = five.match?.share
  assert.equal(share, 12n * unit)
  const steps = rates.map(({ share }, i) => ({ total: share, amount: share - (rates[i - 1]?.share ?? 0n) }))
  const holds = students.flatMap(limit => steps.filter(step => step.total <= limit))
  const settled = holds.filter(step => step.total <= share)
  const released = holds.filter(step => step.total > share)
  const sum = (legs: typeof steps) => legs.reduce((total, leg) => total + leg.amount, 0n)
  assert.deepEqual([holds.length, settled.length, released.length], [13, 10, 3])
  assert.equal(sum(holds), five.reserved)
  assert.equal(sum(settled), five.collected)
  assert.equal(sum(released), five.released)
  assert.equal(five.reserved, 69n * unit)
  assert.equal(five.collected, fee)
  assert.equal(five.released, 9n * unit)
  const paid = students.map(() => share)
  const newcomer = 10n * unit
  assert.throws(() => expand(paid, [newcomer - 1n], rates))
  const six = expand(paid, [newcomer], rates)
  assert.equal(six.credit, 2n * unit)
  assert.equal(six.returned, BigInt(paid.length) * six.credit)
  assert.equal(six.returned, newcomer)
  assert.equal(six.gross, 70n * unit)
  assert.equal(six.gross - six.returned, fee)
  assert.throws(() => plan([...students, newcomer, newcomer], rates))
  t.diagnostic(`F25 simulation, test CKB · 4 students, no booking. 5 students, ${holds.length} holds for ${display(five.reserved)}, ` +
    `${settled.length} settled for ${display(five.collected)}, ${released.length} released for ${display(five.released)}. ` +
    `6 students, ${paid.length} × ${display(six.credit)} returned. ${display(six.gross)} − ${display(six.returned)} = ${display(fee)}.`)
})
