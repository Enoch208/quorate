import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, identify, login, switchRole } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, publish } from '../apps/web/server/payments/store.ts'
import { access, cookieName, phoneCommand } from '../apps/web/server/phone/access.ts'
import { limitRequests } from '../apps/web/server/phone/proxy.ts'
import { db } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

function setup() {
  const p = profile()
  p.phoneOrigin = 'https://phone.invalid:8443'
  p.walletOrigin = 'https://phone.invalid:8444'
  p.practiceDigest = digest('desk')
  p.inventory = {
    mode: 'operator', resource: p.pool, practice: true, timeZone: 'UTC',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString(),
  }
  p.slot.inventory = p.inventory
  return p
}

test('a remote session is pinned to its game, payer, two HTTPS origins and credential', async () => {
  const p = setup()
  const other = setup()
  const { id } = await makeGame(p)
  const second = await makeGame(other)
  const before = await access(db, [p, other], id, '')
  assert.equal(before.view.phone, true)
  assert.equal(before.view.actor, null)
  assert.equal(before.view.slot, null)
  assert.equal(before.view.game, null)
  for (const code of ['desk', 'code-V', 'code-P01', 'code-P09']) {
    await assert.rejects(() => access(db, [p], id, '', { action: 'login', code }), Problem)
  }
  assert.equal(login(p, 'code-P10'), null)
  const desk = login(p, 'desk', true)
  assert(desk)
  assert.equal(switchRole(p, desk, 'P10', true), null)
  assert.equal((await access(db, [p], id, desk)).view.actor, null)
  const { view, setCookie } = await access(db, [p, other], id, '', { action: 'login', code: 'code-P10' })
  assert.equal(view.game?.id, id)
  assert.equal(view.phoneWalletOrigin, p.walletOrigin)
  assert.equal(view.phoneOrigin, undefined)
  assert.equal(view.practiceDesk, undefined)
  assert.deepEqual(view.games, [])
  assert(setCookie)
  assert(setCookie.startsWith(cookieName))
  assert.match(setCookie, /Secure; HttpOnly; SameSite=Strict/)
  const token = setCookie.slice(cookieName.length + 1).split(';')[0]
  assert.equal(identify(p, token, true), null)
  assert.equal((await access(db, [p], id, token)).view.actor, 'P10')
  assert.equal((await access(db, [p, other], second.id, token)).view.actor, null)
  for (const changed of [
    { ...p, phoneOrigin: other.walletOrigin }, { ...p, walletOrigin: other.phoneOrigin },
    { ...p, codes: { ...p.codes, P10: digest('changed') } },
  ]) assert.equal((await access(db, [changed], id, token)).view.actor, null)
  assert.equal((await access(db, [p], id, `${token}.`)).view.actor, null)
  const input = { action: 'join' as const, id, limit: '7.20', version: 1 }
  await assert.rejects(() => access(db, [p], id, token, input, 'P01'), Problem)
  await assert.rejects(() => access(db, [p], id, token, input, 'P10'), Problem)
  await assert.rejects(() => access(db, [p], id, token, { ...input, id: second.id }, 'P10'), Problem)
  await service(db, p, 'V', id, { action: 'grant', attested: true, calendarReference: 'CAL-01', version: 1, id })
  const held = await access(db, [p], id, token, { ...input, version: 2 }, 'P10')
  assert.equal(held.view.game?.inventory?.calendarReference, undefined)
  assert.equal(held.view.game?.held, '0.00')
  const [game] = await load(db, p, id)
  assert.equal(game.attempts[0].approval?.status, 'pending')
  const out = await access(db, [p], id, token, { action: 'logout' })
  assert.equal(out.view.actor, null)
  assert.match(out.setCookie ?? '', /Max-Age=0/)
})

async function makeGame(p: ReturnType<typeof setup>) {
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const game = createGame(p, 'P01')
  assert(await publish(db, game, p))
  return game
}

test('the phone gateway accepts only exact player commands and limits repeated requests', () => {
  const id = randomBytes(24).toString('hex')
  for (const action of ['confirm', 'cancel', 'publish', 'grant', 'offer', 'switch', 'close', 'reject', 'create']) {
    assert.throws(() => phoneCommand({ action, id, version: 1 }, id), Problem)
  }
  for (const action of ['leave', 'claim']) {
    const input = { action, id, version: 2 }
    assert.deepEqual(phoneCommand(input, id), input)
    assert.throws(() => phoneCommand({ ...input, extras: true }, id), Problem)
  }
  assert.throws(() => phoneCommand({ action: 'login', code: 'test', role: 'V' }, id), Problem)
  const limit = limitRequests()
  limit('client', 1)
  assert.throws(() => limit('client', 1), Problem)
  limit('other', 1)
})
