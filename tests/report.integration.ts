import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportCsv, totals } from '../apps/web/lib/report.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load } from '../apps/web/server/payments/store.ts'
import { fixture } from './replacement-db.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

const all = { basis: 'service' as const, from: '', to: '' }

test('V-only report follows a booked replacement, outstanding payout, receipt and cancellation', async () => {
  const { p, act, drain, id } = await fixture()
  const snapshot = async (selected: string | null = null) => {
    const report = (await service(db, p, 'V', selected)).report
    assert.ok(report)
    assert.equal(report.incomplete, false)
    assert.equal(report.bookings.length, 1)
    assert.equal(report.bookings[0].id, id)
    return report
  }
  assert.equal((await service(db, p, 'P01', null)).report, undefined)
  assert.equal((await service(db, p, 'P10', id)).report, undefined)
  assert.equal((await service(db, profile(), 'V', null)).report?.bookings.length, 0)
  const initial = await snapshot(id)
  assert.equal(totals(initial.bookings).collected, 7200000000n)
  assert.equal(initial.bookings[0].state, 'Booked')
  const [game] = await load(db, p, id)
  const text = JSON.stringify(initial)
  for (const attempt of game.attempts) {
    assert(!text.includes(attempt.hash))
    assert(!text.includes(attempt.secret))
    assert(!text.includes(attempt.signed))
    if (attempt.address) assert(!text.includes(attempt.address))
  }
  assert.doesNotMatch(text, /"limit"|P0[1-9]|"player"|"payer"|"code"/)
  await act('P10', 'acceptReplacement', '8.00')
  await drain()
  await act('V', 'confirm')
  const due = await snapshot()
  assert.equal(totals(due.bookings).due, 800000000n)
  assert.equal(due.bookings[0].lines.filter(line => line.replacement).length, 2)
  assert.match(reportCsv(due, all), /"Due","800000000"/)
  await act('P02', 'claim')
  await drain()
  await reconnect()
  const paid = await snapshot()
  assert.equal(totals(paid.bookings).due, 0n)
  assert.equal(totals(paid.bookings).returned, 800000000n)
  assert.equal(totals(paid.bookings).net, 7200000000n)
  await act('V', 'cancel')
  const cancelled = await snapshot()
  assert.equal(cancelled.bookings[0].state, 'Cancelled')
  assert.equal(totals(cancelled.bookings).due, 7200000000n)
  await act('P01', 'claim')
  await drain()
  const partial = await snapshot()
  assert.equal(totals(partial.bookings).due, 6400000000n)
  const [account] = await db`SELECT sum(amount)::text balance FROM q_postings WHERE account='V' AND game=${id}`
  assert.equal(String(totals(partial.bookings).net), account.balance)
})

test('unreconciled principal suppresses the report and export without changing the payment', async () => {
  const { p, id } = await fixture(false)
  await db`UPDATE q_payments SET principal=principal+1 WHERE game=${id} AND leg='leg-1'`
  const { report } = await service(db, p, 'V', id)
  assert.ok(report?.incomplete)
  assert.equal(reportCsv(report, all), '')
  assert.equal(report.bookings.length, 0)
})
