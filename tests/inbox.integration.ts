import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CombineOperation } from '../apps/web/lib/combine.ts'
import type { InboxCommand, NoticeKind } from '../apps/web/lib/inbox.ts'
import type { Command } from '../apps/web/lib/testnet.ts'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { digest, players } from '../apps/web/server/payments/config.ts'
import { inboxView } from '../apps/web/server/payments/inbox.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { revise, tick } from '../apps/web/server/payments/store.ts'
import { phoneCommand } from '../apps/web/server/phone/access.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function fixture(resource: string) {
  const p = profile()
  const w = wallets()
  p.inventory = {
    resource, mode: 'operator', practice: true, timeZone: 'Europe/London',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3_600_000).toISOString(),
  }
  p.slot.inventory = p.inventory
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { game } = await service(db, p, 'P01', null, { action: 'create' })
  assert(game)
  const { id } = game
  const view = async (actor: string, input?: Command) => {
    const data = await service(db, p, actor, id, input)
    assert(data.game && data.inbox)
    return { game: data.game, inbox: data.inbox }
  }
  const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) =>
    view(actor, { id, action, version: (await view(actor)).game.version, limit })
  const update = async (actor: string, operation: InboxCommand['operation'], message: string | null = null) =>
    (await view(actor, { action: 'inbox', operation, game: id, message })).inbox
  const list = async (actor: string, kind?: NoticeKind) =>
    (await view(actor)).inbox.messages.filter(m => !kind || m.kind === kind)
  const grant = () => view('V', { action: 'grant', id, version: game.version, attested: true, calendarReference: resource })
  const drain = async () => {
    for (let i = 0; i < 250; i++) if (!(await tick(db, p, w.port, id))) return
    throw new Error('Payments did not settle.')
  }
  const fund = async () => {
    await grant()
    for (const player of players.slice(0, 8)) await act(player, 'join', '9.00')
    await drain()
    await act('P01', 'close')
    await drain()
    assert.equal((await view('V')).game.state, 'funded')
  }
  return { id, p, w, update, act, list, grant, drain, fund }
}

test('threshold alerts are opt-in, current, private and deduplicated across retries and reconnects', async () => {
  const { p, id, update, act, list, grant, drain } = await fixture('INBOX-001')
  assert.equal((await list('V', 'calendar')).length, 1)
  assert.deepEqual(await list('P01'), [])
  await grant()
  assert.deepEqual(await list('V'), [])
  assert.equal((await list('P01', 'granted')).length, 1)
  assert.equal((await update('P01', 'subscribe')).subscribed, true)
  await assert.rejects(() => update('V', 'subscribe'), Problem)
  for (const player of players.slice(0, 7)) await act(player, 'join', '9.00')
  await drain()
  const [first] = await list('P01', 'threshold')
  assert.equal(first.amount, '9.00')
  assert.equal(first.read, false)
  assert.deepEqual(await list('P02'), [])
  await assert.rejects(() => update('P02', 'read', first.id), Problem)
  await assert.rejects(() => update('V', 'dismiss', first.id), Problem)
  await Promise.all([update('P01', 'read', first.id), update('P01', 'read', first.id)])
  await reconnect()
  await update('P01', 'subscribe')
  assert.deepEqual(await list('P01', 'threshold'), [{ ...first, read: true }])
  await act('P08', 'join', '9.00')
  await drain()
  assert.deepEqual((await list('P01', 'threshold')).map(i => i.amount), ['8.00'])
  assert.equal((await update('P10', 'subscribe')).messages[0].amount, '8.00')
  assert.deepEqual((await update('P10', 'unsubscribe')).messages, [])
  await act('P09', 'join', '9.00')
  await drain()
  assert.deepEqual(await list('P10'), [])
  const [last] = await list('P01', 'threshold')
  assert.equal(last.amount, '7.20')
  const input: InboxCommand = { action: 'inbox', operation: 'dismiss', game: null, message: last.id }
  await assert.rejects(() => service(db, profile(), 'P01', null, input), Problem)
  await service(db, p, 'P01', null, input)
  await reconnect()
  assert.deepEqual(await list('P01', 'threshold'), [])
  const rows = await db`SELECT event FROM q_inbox WHERE game=${id} AND actor='P01' AND kind='threshold'`
  assert.equal(rows.length, 3)
})

test('booking needs a venue decision and refund receipt needs verified settlement', async () => {
  const { p, id, fund, act, list, drain } = await fixture('INBOX-002')
  await fund()
  assert.equal((await list('V', 'decision')).length, 1)
  assert.deepEqual(await list('P01', 'booked'), [])
  await act('V', 'confirm')
  assert.deepEqual((await list('V')).map(m => m.kind), ['booked'])
  assert.equal((await list('P01', 'booked')).length, 1)
  assert.deepEqual(await list('P10'), [])
  await act('V', 'cancel')
  assert.equal((await list('P01', 'cancelled')).length, 1)
  const [owed] = await list('P01', 'owed')
  assert.equal(owed.amount, '9.00')
  assert.equal(owed.resolved, false)
  assert.deepEqual(await list('V', 'owed'), [])
  await act('P01', 'claim')
  assert.deepEqual(await list('P01', 'received'), [])
  await drain()
  await reconnect()
  const [received] = await list('P01', 'received')
  assert.equal(received.amount, owed.amount)
  assert.equal(received.read, false)
  assert.deepEqual((await list('P01', 'owed')), [{ ...owed, resolved: true, read: true }])
  assert.deepEqual(await list('P02', 'received'), [])
  const all = await inboxView(db, p, 'P01', null)
  assert.deepEqual(all.messages, await list('P01'))
  assert.doesNotMatch(JSON.stringify(all), /hash|limit|P02|invoice|calendarReference|INBOX-002/)
  const rows = await db`SELECT hash FROM q_payments WHERE game=${id} AND payer='V' AND recipient='P01'`
  assert.equal(rows.length, 1)
})

test('a replacement offer goes to one waiting player until they decline or accept', async () => {
  const { fund, act, list, drain } = await fixture('INBOX-003')
  await fund()
  await act('V', 'confirm')
  await act('P01', 'requestReplacement')
  await act('P09', 'waitForSeat')
  await act('P10', 'waitForSeat')
  assert((await list('P09', 'replacement'))[0].expires)
  assert.deepEqual(await list('P10'), [])
  await act('P09', 'declineReplacement')
  assert.deepEqual(await list('P09'), [])
  assert((await list('P10', 'replacement'))[0].expires)
  await act('P10', 'acceptReplacement', '9.00')
  await drain()
  assert.deepEqual(await list('P10'), [])
  assert.deepEqual(await list('P01', 'replaced'), [])
  await act('V', 'confirm')
  assert.equal((await list('P10', 'booked')).length, 1)
  assert.equal((await list('P01', 'replaced')).length, 1)
  assert.equal((await list('P01', 'owed'))[0].amount, '9.00')
})

test('phone inbox is invitation-bound, and approval gets at most one reminder and no automatic send', async t => {
  const { p, id, grant, w, act, list, update } = await fixture('INBOX-004')
  p.phoneOrigin = 'https://phone.invalid:8443'
  p.walletOrigin = 'https://phone.invalid:8444'
  p.nodes.P10.url = 'https://gateway.invalid'
  p.nodes.P10.token = digest('token')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'refused' }))
  await grant()
  await act('P10', 'join', '7.20')
  await tick(db, p, w.port, id)
  const [wallet] = await list('P10', 'wallet')
  assert.equal(wallet.amount, '7.20')
  assert(wallet.expires)
  assert.deepEqual(await list('P01', 'wallet'), [])
  await assert.rejects(() => inboxView(db, p, 'P10', null), Problem)
  const input: InboxCommand = { action: 'inbox', operation: 'read', game: id, message: wallet.id }
  assert.deepEqual(phoneCommand(input, id), input)
  for (const patch of [{ game: null }, { game: 'f'.repeat(48) }, { actor: 'P01' }, { message: null }, { message: 'x' }])
    assert.throws(() => phoneCommand({ ...input, ...patch }, id), Problem)
  await update('P10', 'read', wallet.id)
  await db`UPDATE q_inbox SET created_at=now()-interval '2 minutes', expires_at=now()+interval '45 seconds'
    WHERE id=${wallet.id}`
  await revise(db, p.pool, id, 'P10', 'test', () => {})
  const [reminder] = await list('P10', 'wallet')
  assert.equal(reminder.reminder, true)
  assert.equal(reminder.read, false)
  await update('P10', 'read', wallet.id)
  await revise(db, p.pool, id, 'P10', 'test', () => {})
  assert.equal((await list('P10', 'wallet'))[0].read, true)
  await tick(db, p, w.port, id)
  assert.deepEqual(await list('P10', 'wallet'), [])
  assert.equal(w.calls.size, 0)
})

test('merge notices follow unapproved captains, then members and venue with no stale votes', async () => {
  const { id, p, list } = await fixture('INBOX-005')
  const combine = async (actor: string, operation: CombineOperation) => {
    const { game } = await service(db, p, actor, id)
    assert(game)
    await service(db, p, actor, id, { action: 'combine', operation, version: game.version, game: id })
  }
  await combine('P01', 'start')
  await combine('P07', 'lead')
  for (const actor of players.slice(1, 6)) await combine(actor, 'six')
  for (const actor of players.slice(7)) await combine(actor, 'four')
  assert.deepEqual(await list('V'), [])
  await combine('P01', 'approve')
  assert.deepEqual(await list('P01'), [])
  assert.equal((await list('P07', 'merge')).length, 1)
  await combine('P10', 'withdraw')
  assert.deepEqual(await list('P07'), [])
  await combine('P10', 'four')
  assert.equal((await list('P01', 'merge')).length, 1)
  await combine('P01', 'approve')
  await combine('P07', 'approve')
  assert.equal((await list('P10', 'mixed')).length, 1)
  assert.equal((await list('V', 'calendar')).length, 1)
})
