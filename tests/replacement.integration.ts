import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture } from './replacement-db.ts'
import { db, reconnect } from './temporary-db.ts'

test('replacement serialises acceptance against retention and atomically rotates the pass and reimbursement', async () => {
  const { act, view, scan, code, drain, id } = await fixture()
  const rev = (await view('P10')).version
  const results = await Promise.allSettled([
    act('P10', 'acceptReplacement', '8.00', rev), act('P02', 'keepPlace', undefined, rev),
  ])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  if (results[1].status === 'fulfilled') {
    assert.equal((await view('P10')).proofs.length, 0)
    await act('P02', 'requestReplacement')
    await act('P10', 'acceptReplacement', '8.00')
  }
  await reconnect()
  await drain()
  assert.equal((await view('P10')).admission, undefined)
  assert.equal((await view('P02')).admission?.role, 'player')
  assert.equal((await view('P02')).owed, '0.00')
  const version = (await view('V')).version
  const attempts = await Promise.allSettled([1, 2].map(() => act('V', 'confirm', undefined, version)))
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1)
  await reconnect()
  const original = await view('P02')
  const incoming = await view('P10')
  assert.equal(original.admission, undefined)
  assert.equal(original.owed, '8.00')
  assert.equal(incoming.paid, '8.00')
  assert.equal(incoming.count, 9)
  await assert.rejects(() => scan(code))
  const pass = incoming.admission
  assert(pass?.role === 'player' && pass.pass)
  assert.notEqual(pass.pass.code, code)
  await scan(pass.pass.code)
  await act('P02', 'claim')
  await drain()
  await assert.rejects(() => act('P02', 'claim'))
  const paid = await view('P02')
  assert.equal(paid.received, '8.00')
  assert.equal(paid.owed, '0.00')
  const [credit] = await db`SELECT count(*)::int AS n FROM q_payments WHERE game=${id} AND recipient='P02'`
  assert.equal(credit.n, 1)
  const [balance] = await db`SELECT sum(amount) AS balance FROM q_postings WHERE game=${id}`
  assert.equal(balance.balance, '0')
})

test('the current holder checking in blocks a switch and preserves the paid substitute’s claim', async () => {
  const { act, view, drain, scan, code } = await fixture()
  await act('P10', 'acceptReplacement', '8.00')
  await drain()
  await scan(code)
  await assert.rejects(() => act('V', 'confirm'), /already checked in/)
  await act('V', 'reject')
  await assert.rejects(() => act('P02', 'requestReplacement'), /already checked in/)
  const old = (await view('P02')).admission
  assert(old?.role === 'player' && old.checkedAt)
  assert.equal((await view('P10')).owed, '8.00')
  assert.equal((await view('P10')).admission, undefined)
  await act('P10', 'claim')
  await drain()
  assert.equal((await view('P10')).received, '8.00')
})

test('an existing check-in blocks the offer before payment and leaves the waitlist intact', async () => {
  const { act, view, drain, scan, code } = await fixture()
  await scan(code)
  await assert.rejects(() => act('P10', 'acceptReplacement', '8.00'), /already checked in/)
  await drain()
  const substitute = await view('P10')
  assert.equal(substitute.proofs.length, 0)
  assert.equal(substitute.replacement?.position, 1)
  await act('P03', 'requestReplacement')
  assert.equal((await view('P10')).replacement?.canAccept, true)
})
