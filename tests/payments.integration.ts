import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { db, reconnect } from './temporary-db.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { certified, probe } from '../apps/web/server/payments/probe.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { profile, wallets } from './wallet-fixture.ts'

test('payment probe verifies original balances, cancellation and both directions only once', async () => {
  const p = { ...profile(), slot: null, operatorDesk: true as const }
  const w = wallets()
  assert(!(await certified(db, p, w.port)))
  await probe(db, p, w.port)
  assert(await certified(db, p, w.port))
  await probe(db, p, w.port)
  assert.equal((await load(db, p)).length, 0)
  assert.equal(w.calls.size, 3)
  assert.equal(w.released.size, 1)
  assert.equal(w.paid.size, 2)
})

async function start() {
  const p = profile()
  const w = wallets()
  p.slot.venue += p.pool.slice(0, 10)
  const captain = 'P01'
  const create = () => service(db, p, captain, null, { action: 'create' })
  await assert.rejects(create)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  await assert.rejects(() => service(db, p, 'P02', null, { action: 'create' }))
  const results = await Promise.allSettled([create(), create()])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const [game] = await load(db, p)
  const id = game.id
  const view = async (actor = captain) => {
    const data = await service(db, p, actor, id)
    assert(data.game)
    return data.game
  }
  const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) => {
    const { version } = await view(actor)
    await service(db, p, actor, id, { id, version, action, limit })
  }
  const drain = async () => {
    for (let i = 0; i < 200; i++) {
      if (!(await tick(db, p, w.port, id))) return
    }
    throw new Error('Payment worker did not reach a resting state')
  }
  return { act, view, drain, w, p, id }
}

test('F19 verifies all 24 holds, clears the unused 14 and requires separate venue confirmation', async () => {
  const { act, view, drain, w, p, id } = await start()
  for (const [i, player] of players.entries()) await act(player, 'join', i < 7 ? '9.00' : '7.20')
  assert.equal((await view()).count, 0)
  await drain()
  assert.equal((await view()).count, 10)
  assert.equal(w.holds.size, 24)
  assert.equal((await view('P10')).proofs.length, 1)
  await assert.rejects(() => act('P02', 'close'))
  await assert.rejects(() => act('V', 'confirm'))
  await act('P01', 'close')
  await drain()
  assert.equal(w.holds.size, 0)
  assert.equal(w.paid.size, 10)
  assert.equal(w.released.size, 14)
  assert.equal((await view()).state, 'funded')
  await assert.rejects(() => act('P01', 'confirm'))
  await act('V', 'confirm')
  const v = await view()
  assert.equal(v.state, 'booked')
  assert(v.reference)
  assert.equal(v.totals.paid, '72.00')
  assert.equal(v.released, '1.80')
  await assert.rejects(() => service(db, p, 'P01', id, { action: 'join', limit: '7.20', version: 1, id }))
  const [result] = await db`SELECT sum(amount) AS balance FROM q_postings WHERE game=${id}`
  assert.equal(result.balance, '0')
})

test('F05 releases 23 holds without charging or issuing any reverse transfers', async () => {
  const { act, view, drain, w } = await start()
  for (const [i, player] of players.slice(0, 9).entries()) await act(player, 'join', i < 7 ? '9.00' : '7.20')
  await drain()
  await act('P01', 'close')
  await drain()
  assert.equal((await view()).state, 'unfilled')
  assert.equal(w.released.size, 23)
  assert.equal(w.paid.size, 0)
  assert.equal((await view()).totals.owed, '0.00')
})

test('F07 and F11 preserve the first three refunds across database reconnect, returning 14.40 exactly once', async () => {
  const { act, view, drain, w, p, id } = await start()
  for (const player of players.slice(0, 8)) await act(player, 'join', '9.00')
  await drain()
  await act('P01', 'close')
  await drain()
  await act('V', 'confirm')
  await act('P09', 'join', '7.20')
  await drain()
  assert.equal((await view()).pendingCount, 1)
  assert.equal(w.paid.size, 24)
  await act('P10', 'join', '7.20')
  await drain()
  await act('V', 'confirm')
  assert.equal((await view()).owed, '1.80')
  assert.equal((await view()).totals.owed, '14.40')
  await assert.rejects(() => act('V', 'claim'))
  for (const player of players.slice(0, 8)) await act(player, 'claim')
  for (let i = 0; i < 40 && w.paid.size < 29; i++) await tick(db, p, w.port, id)
  assert.equal((await view()).totals.owed, '9.00')
  await reconnect()
  await drain()
  await assert.rejects(() => act('P01', 'claim'))
  assert.equal((await view()).totals.received, '14.40')
  assert.equal(w.paid.size, 34)
  const [result] = await db`SELECT sum(amount) AS net FROM q_postings WHERE account='V' AND game=${id}`
  assert.equal(result.net, '7200000000')
  const [{ n }] = await db`SELECT COUNT(DISTINCT hash) n FROM q_payments WHERE game=${id} AND payer='V'`
  assert.equal(n, '8')
})

test('P10 can be an early player, recover the remaining 1.80 and never claim it twice', async () => {
  const { act, view, drain, w, id } = await start()
  const others = players.slice(0, 7)
  for (const player of [...others, 'P10']) await act(player, 'join', '9.00')
  await drain()
  await act('P01', 'close')
  await drain()
  await act('V', 'confirm')
  assert.equal((await view('P10')).paid, '9.00')
  await act('P08', 'join', '7.20')
  await drain()
  assert.equal((await view()).pendingCount, 1)
  assert.equal((await view('P10')).owed, '0.00')
  await act('P09', 'join', '7.20')
  await drain()
  await act('V', 'confirm')
  assert.equal((await view('P10')).owed, '1.80')
  for (const player of others) await act(player, 'claim')
  await drain()
  await reconnect()
  const due = await view('P10')
  assert.equal(due.totals.owed, '1.80')
  assert.equal(due.totals.received, '12.60')
  assert.equal(due.received, '0.00')
  await act('P10', 'claim')
  await drain()
  await assert.rejects(() => act('P10', 'claim'))
  const receipt = await view('P10')
  assert.equal(receipt.received, '1.80')
  assert.equal(receipt.totals.received, '14.40')
  assert.equal(receipt.totals.owed, '0.00')
  assert.deepEqual([...w.paid.values()].filter(t => t.to === 'P10').map(t => t.amount), [180000000n])
  const [result] = await db`SELECT sum(amount) AS net FROM q_postings WHERE account='V' AND game=${id}`
  assert.equal(result.net, '7200000000')
})

async function fundedEight() {
  const session = await start()
  for (const id of players.slice(0, 8)) await session.act(id, 'join', '9.00')
  await session.drain()
  await session.act('P01', 'close')
  await session.drain()
  return session
}

test('one failed late settlement preserves all eight seats and reimburses only the successful payer', async () => {
  const { act, view, drain, w } = await fundedEight()
  await act('V', 'confirm')
  const reference = (await view()).reference
  await act('P09', 'join', '7.20')
  await act('P10', 'join', '7.20')
  const settle = w.port.settle
  w.port.settle = (t, secret) => (t.from === 'P10' ? w.port.cancel(t) : settle(t, secret))
  await drain()
  const original = await view()
  assert.equal(original.count, 8)
  assert.equal(original.reference, reference)
  assert.equal(original.owed, '0.00')
  assert.equal((await view('P09')).owed, '7.20')
  assert.equal((await view('P10')).paid, '0.00')
  await act('P09', 'claim')
  await drain()
  assert.equal((await view()).totals.received, '7.20')
})

test('venue refusal after collection issues no reference and leaves eight separate claims', async () => {
  const { act, view, drain } = await fundedEight()
  await act('V', 'reject')
  assert.equal((await view()).reference, null)
  assert.equal((await view()).totals.owed, '72.00')
  await assert.rejects(() => act('V', 'confirm'))
  for (const id of players.slice(0, 8)) await act(id, 'claim')
  await drain()
  assert.deepEqual((await view()).totals, { paid: '72.00', received: '72.00', owed: '0.00' })
})

test('sequential late entrants generate 17 separate returns and 72.00 in retained principal', async () => {
  const { act, view, drain, w } = await fundedEight()
  await act('V', 'confirm')
  for (const index of [8, 9]) {
    await act(players[index], 'join', index === 8 ? '8.00' : '7.20')
    await drain()
    await act('V', 'confirm')
    for (const id of players.slice(0, index)) await act(id, 'claim')
    await drain()
  }
  assert.equal([...w.paid.values()].filter(t => t.from === 'V').length, 17)
  assert.deepEqual((await view()).totals, { paid: '87.20', received: '15.20', owed: '0.00' })
})
