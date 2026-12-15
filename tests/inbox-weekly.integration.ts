import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { mandateDraft, mandatePayload } from '../apps/web/lib/mandate.ts'
import type { WeeklyCommand, WeeklyTerms } from '../apps/web/lib/weekly.ts'
import { inboxView } from '../apps/web/server/payments/inbox.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const first = '2099-03-07'
const hour = 3_600_000
const deadline = Date.parse(`${first}T16:00:00Z`)
const terms: WeeklyTerms = { mode: 'ask', first, from: '16:00', to: '18:00', limit: '8.00', monthly: '16.00' }

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: deadline - 27 * hour })
  const p = profile()
  p.inventory = { mode: 'operator', timeZone: 'UTC', resource: p.pool, practice: true, endsAt: `${first}T18:00:00Z` }
  p.slot = { ...p.slot, inventory: p.inventory, startsAt: `${first}T17:00:00Z`, deadline: new Date(deadline).toISOString() }
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { game } = await service(db, p, 'P01', null, { action: 'create' })
  assert(game)
  const id = game.id
  const w = wallets()
  const poll = () => tick(db, p, w.port, id)
  const list = async (actor: string, scope: string | null = id) =>
    (await inboxView(db, p, actor, scope)).messages.filter(m => m.kind === 'weekly')
  const grant = () => service(db, p, 'V', id,
    { action: 'grant', id, attested: true, calendarReference: p.pool, version: game.version })
  return { id, p, poll, list, grant, w }
}

test('N01 weekly prompts appear once at 24h, stay private, respect read, skip and dismissal and expire', async t => {
  const { id, p, poll, list, grant, w } = await setup(t)
  const actor = 'P03'
  const change = (operation: WeeklyCommand['operation'], version: number, data = {}) =>
    service(db, p, actor, id, { action: 'weekly', operation, version, data: { context: id, ...data } })
  await change('save', 0, { terms })
  t.mock.timers.setTime(deadline - 24 * hour - 1)
  await poll()
  assert.deepEqual(await list(actor), [])
  t.mock.timers.setTime(deadline - 24 * hour)
  await Promise.all([poll(), poll()])
  const [notice] = await list(actor)
  assert.deepEqual(notice.weekly, { date: first, mode: 'ask', pending: true, opens: null })
  assert.equal(notice.amount, terms.limit)
  assert.equal(notice.expires, p.slot.deadline)
  assert.deepEqual(await list(actor, null), [notice])
  assert.deepEqual(await list('P01'), [])
  assert.deepEqual(await list('V'), [])
  await service(db, p, actor, id, { action: 'inbox', game: id, message: notice.id, operation: 'read' })
  await grant()
  await reconnect()
  await poll()
  const [read] = await list(actor)
  assert.equal(read.id, notice.id)
  assert.equal(read.read, true)
  assert.equal(read.weekly?.pending, false)
  await change('skip', 1, { date: first })
  assert.deepEqual(await list(actor), [])
  await change('restore', 2, { date: first })
  await poll()
  const [restored] = await list(actor)
  assert.notEqual(restored.id, notice.id)
  await service(db, p, actor, id, { action: 'inbox', game: id, message: restored.id, operation: 'dismiss' })
  await poll()
  assert.deepEqual(await list(actor), [])
  await change('save', 3, { terms: { ...terms, mode: 'remind', limit: '7.20' } })
  await poll()
  const [edited] = await list(actor)
  assert.equal(edited.weekly?.mode, 'remind')
  assert.equal(edited.amount, '7.20')
  t.mock.timers.setTime(deadline)
  assert.deepEqual(await list(actor), [])
  assert.equal(w.calls.size, 0)
})

test('N01 signed plan warns 24h before auto-join opens and disappears before dispatch', async t => {
  const { id, p, poll, list, grant, w } = await setup(t)
  const actor = 'P02'
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const approvalKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
  p.standing = { actor, approvalKey, origin: 'http://127.0.0.1:5934' }
  const { weekly } = await service(db, p, actor, id)
  assert(weekly?.source && weekly.agent && weekly.challenge)
  const auto = { ...terms, mode: 'auto' as const }
  const command: WeeklyCommand = { action: 'weekly', operation: 'save', version: 0, data: { context: id, terms: auto } }
  const rule = mandateDraft({ ...weekly.source, ...auto, recordedAt: '', status: 'active', version: 0, skipped: [] }, command)
  const payload = mandatePayload(weekly.agent, rule, 'save', weekly.challenge)
  const signature = sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  command.data.approval = { challenge: weekly.challenge, signature, code: 'code-P02' }
  await service(db, p, actor, id, command)
  await grant()
  t.mock.timers.setTime(deadline - 26 * hour - 1)
  await poll()
  assert.deepEqual(await list(actor), [])
  t.mock.timers.setTime(deadline - 26 * hour)
  await poll()
  const [notice] = await list(actor)
  assert.deepEqual(notice.weekly, { date: first, mode: 'auto', pending: false, opens: new Date(deadline - 2 * hour).toISOString() })
  assert.equal(notice.amount, auto.limit)
  assert.deepEqual((await inboxView(db, { ...p, standing: undefined }, actor, id)).messages, [])
  t.mock.timers.setTime(deadline - 2 * hour)
  assert.deepEqual(await list(actor), [])
  assert.equal(w.calls.size, 0)
})

test('N01 a phone plan reveals the original invitation only, even with another matching game', async t => {
  const { id, p, poll, list, w } = await setup(t)
  p.phoneOrigin = 'https://phone.invalid:8443'
  p.walletOrigin = 'https://phone.invalid:8444'
  await service(db, p, 'P10', id, { action: 'weekly', operation: 'save', version: 0, data: { context: id, terms } })
  p.slot = { ...p.slot, startsAt: `${first}T17:15:00Z` }
  const { game } = await service(db, p, 'P01', null, { action: 'create' })
  assert(game)
  t.mock.timers.setTime(deadline - 23 * hour)
  await poll()
  await tick(db, p, w.port, game.id)
  assert.equal((await list('P10')).length, 1)
  assert.deepEqual(await list('P10', game.id), [])
  await assert.rejects(list('P10', null))
  const rows = await db`SELECT game FROM q_inbox WHERE actor='P10' AND game=${game.id} AND kind='weekly'`
  assert.equal(rows.length, 0)
})
