import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, identify, login, switchRole } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, publish } from '../apps/web/server/payments/store.ts'
import { access, cookieName, deviceCookieName, phoneCommand, playerInviteCode, teamCookieName } from '../apps/web/server/phone/access.ts'
import { phoneOrigins } from '../apps/web/server/phone/index.ts'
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

const operator = () => ({
  ...profile(), slot: null, device: true, operatorDesk: true,
  phoneOrigin: 'https://phone.invalid:8443', walletOrigin: 'https://phone.invalid:8444',
})
const team = 'https://phone.invalid:8447'

test('only an operator device pool can issue separate game codes or bind a private team port', () => {
  const p = operator()
  const id = randomBytes(24).toString('hex')
  const actors = Object.keys(p.codes).filter(a => a !== 'V' && a !== 'P10')
  const codes = actors.map(a => playerInviteCode(p, id, a))
  assert.equal(new Set(codes).size, 9)
  for (const code of codes) {
    assert.match(code, /^[a-f0-9]{16}$/)
    assert.equal(login(p, code), null)
  }
  assert.deepEqual(phoneOrigins([p], 5240, undefined, team), [team])
  assert.throws(() => phoneOrigins([p, p], 5240, undefined, team))
  assert.throws(() => phoneOrigins([p], 5240, 5250, team))
  for (const origin of [p.phoneOrigin, p.walletOrigin, 'http://phone.invalid:8447', 'https://phone.invalid:5240',
    'https://other.invalid:8447', 'https://phone.invalid', 'https://phone.invalid:81', `${team}/other`, ''])
    assert.throws(() => phoneOrigins([p], 5240, undefined, origin))
  for (const actor of ['P1', 'P10', 'P11', 'V', 'p02']) assert.throws(() => playerInviteCode(p, id, actor))
  assert.throws(() => playerInviteCode(p, 'unknown', 'P02'))
  for (const profile of [setup(), { ...p, practiceDigest: digest('desk') }, { ...p, device: false }, { ...p, operatorDesk: false }]) {
    assert.throws(() => phoneOrigins([profile], 5240, undefined, team))
    assert.throws(() => playerInviteCode(profile, id, 'P01'))
  }
})

test('a managed phone code and session stay bound to the game, seat, origin and operator grant', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const p = operator()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { deadline, startsAt, venue } = profile().slot
  async function publishSlot(resource: string) {
    const { offer } = await service(db, p, 'V', null, {
      action: 'offer', venue, resource, timeZone: 'UTC', deadline, startsAt,
      endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
    })
    assert(offer)
    const { game } = await service(db, p, 'P01', null, { action: 'publish', offer })
    assert(game)
    return game.id
  }
  const id = await publishSlot('First field')
  const second = await publishSlot('Private second field')
  const login = { action: 'login', code: playerInviteCode(p, id, 'P01') }
  const reused = { ...p, codes: { ...p.codes, P02: digest(login.code) } }
  await assert.rejects(access(db, [reused], id, '', login, undefined, team), Problem)
  const entry = await access(db, [p], id, '', login, undefined, team)
  assert(entry.setCookie)
  assert(entry.setCookie.startsWith(`${teamCookieName}=`))
  const token = entry.setCookie.split(';')[0].slice(teamCookieName.length + 1)
  const view = entry.view
  assert.equal(view.actor, 'P01')
  assert.equal(view.teamInvite, true)
  assert.equal(view.device, undefined)
  assert.equal(view.canCreate, false)
  assert.equal(view.game?.captain, false)
  assert.equal(view.game?.canCancel, false)
  assert.equal(view.game?.canClose, false)
  assert.deepEqual(view.games, [])
  for (const field of ['operatorDesk', 'phoneWalletOrigin', 'phoneOrigin', 'offer', 'weekly', 'support', 'inbox', 'teamOrigin'])
    assert(!Object.hasOwn(view, field))
  assert(!JSON.stringify(view).includes(second))
  assert(!JSON.stringify(view).includes('Private second field'))
  assert.notEqual(playerInviteCode(p, second, 'P01'), login.code)
  await assert.rejects(access(db, [p], second, '', login, undefined, team), Problem)
  assert.equal((await access(db, [p], second, token, undefined, undefined, team)).view.actor, null)
  assert.equal((await access(db, [p], id, token)).view.actor, null)
  const regular = await access(db, [p], id, '', login)
  assert.equal(regular.view.actor, 'P01')
  assert(regular.setCookie)
  assert(regular.setCookie.startsWith(`${deviceCookieName}=`))
  const other = regular.setCookie.split(';')[0].slice(deviceCookieName.length + 1)
  assert.equal((await access(db, [p], id, other, undefined, undefined, team)).view.actor, null)
  assert.equal((await access(db, [p], id, token, undefined, undefined, 'https://phone.invalid:8449')).view.actor, null)
  for (const next of [{ ...p, codes: { ...p.codes, P01: digest('revoked') } }, { ...p, pool: digest('other') },
    { ...p, walletOrigin: 'https://phone.invalid:8449' }, { ...p, phoneOrigin: 'https://phone.invalid:8449' }]) {
    assert.equal((await access(db, [next], id, token, undefined, undefined, team)).view.actor, null)
    await assert.rejects(access(db, [next], id, '', login, undefined, team), Problem)
  }
  for (const input of [
    { action: 'cancel', id, version: 1 }, { action: 'close', id, version: 1 },
    { action: 'combine', game: id, version: 1, operation: 'six' }, { action: 'waitForSeat', id, version: 1 },
    { action: 'weekly', operation: 'pause', version: 1, data: { context: id } },
    { action: 'join', id, version: 1, limit: '7.20', weeklyVersion: 1 },
    { action: 'join', id: second, version: 1, limit: '7.20' },
  ]) await assert.rejects(access(db, [p], id, token, input, 'P01', team), Problem)
  const { weekly } = await service(db, p, 'P01', second)
  assert(weekly?.defaults)
  await service(db, p, 'P01', second, {
    action: 'weekly', operation: 'save', version: 0, data: { context: second, terms: weekly.defaults },
  })
  const restricted = await access(db, [p], id, token, undefined, undefined, team)
  assert.equal(restricted.view.weekly, undefined)
  assert.equal(restricted.view.game?.weeklyVersion, undefined)
  assert(!JSON.stringify(restricted.view).includes(second))
  await assert.rejects(access(db, [p], id, token, { action: 'join', id, version: 1, limit: '7.20' }, 'P01', team), /check your place/)
  t.mock.timers.tick(12 * 3600_000)
  assert.equal((await access(db, [p], id, token, undefined, undefined, team)).view.actor, null)
})
