import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Reply, SupportCommand } from '../apps/web/lib/support.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { changeSupport, supportView } from '../apps/web/server/payments/support.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { access, cookieName, phoneCommand } from '../apps/web/server/phone/access.ts'
import { fixture } from './replacement-db.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function setup() {
  const { p, id, act, drain } = await fixture(false)
  const read = async (actor: string, game: string | null = id) => supportView(db, p, actor, await load(db, p), game)
  const command = async (request: SupportCommand['request']): Promise<SupportCommand> => ({
    action: 'support', version: (await load(db, p, id))[0].version, game: id, request,
  })
  const reply = async (reference: string, revision: number, value: Reply) =>
    command({ operation: 'respond', reference, revision, reply: value })
  return { p, id, act, drain, read, command, reply }
}

test('receipt case stays private across sessions and concurrent requests cannot duplicate or redirect it', async () => {
  const { p, id, read, command, reply } = await setup()
  const first = (await read('P02'))?.receipt?.lines[0]
  assert.equal(first?.state, 'Paid')
  const original = (await load(db, p, id))[0]
  const open = await command({ operation: 'open', issue: 'amount', line: first.line })
  await assert.rejects(changeSupport(db, p, 'P03', open))
  await assert.rejects(changeSupport(db, p, 'V', open))
  await assert.rejects(changeSupport(db, profile(), 'P02', open))
  await assert.rejects(changeSupport(db, p, 'P02', { ...open, version: 1 }))
  const concurrent = await Promise.allSettled([1, 2].map(() => service(db, p, 'P02', null, open)))
  assert.equal(concurrent.filter(item => item.status === 'fulfilled').length, 1)
  await reconnect()
  const entry = (await read('P02', null))?.cases[0]
  assert.ok(entry?.nextReview)
  assert.match(entry.reference, /^Q-[A-F0-9]{16}$/)
  assert.equal((await read('P01'))?.cases.length, 0)
  assert.equal((await read('P03', null)), undefined)
  assert.equal((await read('V', null))?.cases[0].reference, entry.reference)
  assert.equal(await supportView(db, profile(), 'V', [original], id), undefined)
  const venue = JSON.stringify(await read('V'))
  assert.doesNotMatch(venue, /"limit"|P0[1-9]|"owner"|"payer"|"secret"|"code"/)
  for (const a of original.attempts) {
    assert(!venue.includes(a.hash))
    assert(!venue.includes(a.signed))
    assert(!venue.includes(a.secret))
    if (a.address) assert(!venue.includes(a.address))
  }
  const response = await reply(entry.reference, 1, 'reviewing')
  await assert.rejects(changeSupport(db, p, 'P01', response))
  await assert.rejects(changeSupport(db, p, 'V', await reply(entry.reference, 1, 'returned')))
  assert.equal((await service(db, p, 'V', id, response)).support?.cases[0].status, 'In review')
  await assert.rejects(changeSupport(db, p, 'V', response))
  await changeSupport(db, p, 'V', await reply(entry.reference, 2, 'collected'))
  const updated = (await read('P02'))?.cases[0]
  assert.equal(updated?.status, 'In review')
  assert.deepEqual(updated.history.map(event => event.update), ['opened', 'reviewing', 'collected'])
  const notices = async (actor: string) =>
    (await service(db, p, actor, id)).inbox?.messages.filter(m => m.kind.startsWith('case')).map(m => [m.kind, m.amount])
  assert.deepEqual(await notices('V'), [['caseOpened', null]])
  assert.deepEqual(await notices('P02'), [['caseUpdated', null], ['caseUpdated', null]])
  assert.deepEqual(await notices('P03'), [])
  assert.deepEqual((await load(db, p, id))[0], original)
  assert.equal((await db`SELECT * FROM q_payments WHERE game=${id}`).length, 18)
})

test('a refund case closes only after a matching return and supports a recorded appeal', async () => {
  const { p, id, act, drain, read, command, reply } = await setup()
  await act('V', 'cancel')
  const receipt = (await read('P02'))?.receipt
  const refund = receipt?.lines.find(item => item.state === 'Refund due')
  assert.ok(refund)
  const request = { operation: 'open' as const, issue: 'missing' as const, line: refund.line }
  const reference = await changeSupport(db, p, 'P02', await command(request))
  await assert.rejects(changeSupport(db, p, 'V', await reply(reference, 1, 'returned')))
  await changeSupport(db, p, 'V', await reply(reference, 1, 'claim'))
  assert.equal((await read('P02'))?.cases[0].status, 'Action requested')
  await act('P02', 'claim')
  await drain()
  const closing = await reply(reference, 2, 'returned')
  const [payment] = await db`SELECT principal FROM q_payments WHERE game=${id} AND leg=${refund.line}`
  await db`UPDATE q_payments SET principal=principal+1 WHERE game=${id} AND leg=${refund.line}`
  await assert.rejects(changeSupport(db, p, 'V', closing))
  await db`UPDATE q_payments SET principal=${payment.principal} WHERE game=${id} AND leg=${refund.line}`
  await changeSupport(db, p, 'V', closing)
  const closed = (await read('P02'))?.cases[0]
  assert.equal(closed?.status, 'Closed')
  assert.equal(closed.nextReview, undefined)
  assert.equal(closed.history[0].evidence.state, 'Refund due')
  assert.equal(closed.history[2].evidence.state, 'Received')
  const appeal = await command({ ...request, appeal: { reference, revision: 3 } })
  await assert.rejects(changeSupport(db, p, 'P03', appeal))
  await changeSupport(db, p, 'P02', appeal)
  await assert.rejects(changeSupport(db, p, 'P02', appeal))
  assert.equal((await read('V'))?.cases[0].history[3].update, 'appealed')
})

test('scoped P10 phone reports a held payment without exposing its private limit to V', async () => {
  const p = profile()
  const wallet = wallets()
  p.slot.venue += p.pool.slice(0, 10)
  await db`INSERT INTO q_workers VALUES (${p.pool}, now(), true)`
  const created = (await service(db, p, 'P01', null, { action: 'create' })).game
  assert.ok(created)
  const { id } = created
  await service(db, p, 'P10', id, { action: 'join', id, version: created.version, limit: '9.00' })
  async function drain() {
    for (let i = 0; i < 32; i++) if (!await tick(db, p, wallet.port, id)) return
    assert.fail('Worker could not clear holds')
  }
  await drain()
  const game = (await load(db, p, id))[0]
  const scoped = { ...p, phoneOrigin: 'https://phone.invalid', walletOrigin: 'https://wallet.invalid' }
  const input = phoneCommand({
    action: 'support', game: id, version: game.version, request: { operation: 'open', issue: 'missing', line: 'leg-1' },
  }, id)
  const login = await access(db, [scoped], id, '', { action: 'login', code: 'code-P10' })
  assert(login.setCookie)
  const token = login.setCookie.slice(cookieName.length + 1).split(';')[0]
  await assert.rejects(access(db, [scoped], id, token, input, 'P01'))
  const opened = await access(db, [scoped], id, token, input, 'P10')
  const reference = opened.view.support?.cases[0].reference
  assert.ok(reference)
  assert.deepEqual(opened.view.games, [])
  assert.equal(await supportView(db, scoped, 'P10', [game], null), undefined)
  const desk = await supportView(db, p, 'V', [game], id)
  assert.equal(desk?.cases[0].evidence.state, 'Held')
  assert.equal(desk?.cases[0].evidence.amount, undefined)
  assert.equal(desk?.cases[0].history[0].evidence.amount, undefined)
  assert.deepEqual(desk?.cases[0].replies, ['reviewing', 'venue'])
  await service(db, p, 'P10', id, { action: 'leave', id, version: game.version })
  await drain()
  const released = (await load(db, p, id))[0]
  await changeSupport(db, p, 'V', { action: 'support', game: id, version: released.version,
    request: { operation: 'respond', reference, revision: 1, reply: 'released' } })
  const phone = await supportView(db, scoped, 'P10', [released], id)
  assert.equal(phone?.cases[0].status, 'Closed')
  assert.equal(phone?.cases[0].evidence.state, 'Released')
  assert.equal(wallet.paid.size, 0)
})
