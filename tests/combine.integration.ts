import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CombineOperation } from '../apps/web/lib/combine.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function setup() {
  const p = profile()
  p.inventory = {
    mode: 'operator', practice: true, timeZone: 'Europe/London', resource: p.pool,
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString(),
  }
  p.slot.inventory = p.inventory
  const wallet = wallets()
  await db`INSERT INTO q_workers VALUES (${p.pool}, now(), true)`
  const game = (await service(db, p, 'P01', null, { action: 'create' })).game
  assert.ok(game)
  const id = game.id
  const view = async (actor: string) => {
    const current = (await service(db, p, actor, id)).game
    assert.ok(current)
    return current
  }
  async function combine(actor: string, operation: CombineOperation) {
    return service(db, p, actor, null, { action: 'combine', operation, game: id, version: (await view(actor)).version })
  }
  const grant = async () => service(db, p, 'V', null, {
    action: 'grant', id, version: (await view('V')).version, calendarReference: 'F12-TEST', attested: true,
  })
  const join = async (actor: string, limit = '7.20') =>
    service(db, p, actor, null, { action: 'join', id, version: (await view(actor)).version, limit })
  const close = async () => service(db, p, 'P01', null, { action: 'close', id, version: (await view('P01')).version })
  const work = async () => {
    for (let i = 0; i < 140; i++) if (!await tick(db, p, wallet.port, id)) return
    assert.fail('Test worker did not clear its queue')
  }
  const start = async () => {
    await combine('P01', 'start')
    await combine('P07', 'lead')
    for (const actor of players.slice(1, 6)) await combine(actor, 'six')
    for (const actor of players.slice(7)) await combine(actor, 'four')
    await combine('P01', 'approve')
  }
  return { p, wallet, id, view, combine, grant, join, close, work, start }
}

test('F12 requires two votes, ten fresh approvals and one exclusive calendar entry', async () => {
  const { p, wallet, id, view, combine, grant, join, close, work, start } = await setup()
  await start()
  assert.equal((await view('P07')).combine?.phase, 'voting')
  assert.equal((await view('P07')).combine?.approvals, 1)
  await assert.rejects(grant(), /captains/)
  await assert.rejects(join('P01'), /captains/)
  await assert.rejects(combine('P01', 'approve'))
  await assert.rejects(combine('P10', 'approve'))
  await combine('P10', 'withdraw')
  await combine('P10', 'four')
  assert.equal((await view('P07')).combine?.approvals, 0)
  await combine('P01', 'approve')
  await combine('P07', 'approve')
  await reconnect()
  assert.equal((await view('P02')).combine?.phase, 'approved')
  assert.equal((await view('P02')).canJoin, false)
  assert.equal((await service(db, p, 'P02', null)).games[0].id, id)
  await grant()
  await assert.rejects(grant())
  await assert.rejects(join('P02', '8.00'), /exactly 7.20/)
  assert.equal((await load(db, p, id))[0].attempts.length, 0)
  for (const actor of players.slice(0, 9)) await join(actor)
  await work()
  assert.equal(wallet.paid.size, 0)
  assert.equal(wallet.holds.size, 9)
  await assert.rejects(close(), /ten verified/)
  await join('P10')
  await work()
  const ready = await view('P01')
  assert.equal(ready.count, 10)
  assert.equal(ready.price, '7.20')
  await close()
  await work()
  const funded = await view('V')
  assert.equal(funded.state, 'funded')
  const confirm = { action: 'confirm' as const, id, version: funded.version }
  const result = (await service(db, p, 'V', null, confirm)).game
  assert.equal(result?.state, 'booked')
  assert.equal(result?.combine?.recovered, true)
  await assert.rejects(service(db, p, 'V', null, confirm))
  await assert.rejects(combine('P07', 'decline'))
  const [stored] = await load(db, p, id)
  assert.ok(stored.engine.combine?.recoveredAt)
  assert.notEqual(stored.engine.combine.six.id, stored.engine.combine.four?.id)
  const rows = await db`SELECT roster FROM q_venue_slots WHERE game=${id} AND status='booked'`
  assert.equal(rows.length, 1)
  assert.equal(rows[0].roster, 10)
  const payments = await db`SELECT DISTINCT payer FROM q_payments WHERE game=${id} AND principal=720000000 AND recipient='V'`
  assert.equal(payments.length, 10)
  assert.equal(result?.totals.paid, '72.00')
  assert.equal((await db`SELECT game FROM q_journal WHERE game=${id} AND command='confirm'`).length, 1)
})

test('overlapping payments are blocked and refusal releases all pending shares without collection', async () => {
  const { p, wallet, id, view, combine, grant, join, work, start } = await setup()
  await start()
  await combine('P07', 'approve')
  await grant()
  const other = { ...p, inventory: undefined, slot: { ...p.slot, venue: p.pool, inventory: undefined } }
  const otherGame = (await service(db, other, 'P01', null, { action: 'create' })).game
  assert.ok(otherGame)
  await service(db, other, 'P02', null, { action: 'join', id: otherGame.id, version: 1, limit: '7.20' })
  await assert.rejects(join('P02'), /overlaps/)
  await join('P04')
  await work()
  assert.equal(wallet.holds.size, 1)
  await combine('P10', 'decline')
  await work()
  assert.equal(wallet.paid.size, 0)
  assert.equal(wallet.released.size, 1)
  assert.equal((await view('P04')).state, 'cancelled')
  assert.equal((await view('P04')).released, '7.20')
  assert.equal((await db`SELECT status FROM q_venue_slots WHERE game=${id}`)[0].status, 'released')
})
