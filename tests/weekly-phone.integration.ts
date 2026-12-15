import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'
import { login } from '../apps/web/server/payments/config.ts'
import { phoneOrigins } from '../apps/web/server/phone/index.ts'
import { weeklyAccess, weeklyCookieName } from '../apps/web/server/phone/weekly.ts'
import { owner, setup, terms } from './standing-fixture.ts'
import { db } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

function registration() {
  const p = profile()
  p.nodes.P02.url = 'standing://private'
  p.standing = { actor: 'P02', origin: 'https://private.example:8446' }
  return p
}

test('weekly phone gateway isolates one HTTPS approval origin from device and shared logins', () => {
  const p = registration()
  assert.deepEqual(phoneOrigins([p], 5298), [p.standing?.origin])
  for (const extra of [profile(), registration()]) {
    assert.throws(() => phoneOrigins([p, extra], 5298))
    assert.throws(() => phoneOrigins([extra, p], 5298))
  }
  assert.throws(() => phoneOrigins([p], 5298, 5432))
  assert.throws(() => phoneOrigins([{ ...p, walletOrigin: 'https://private.example' }], 5298))
  assert.throws(() => phoneOrigins([{ ...p, standing: { actor: 'P02', origin: 'http://127.0.0.1:5298' } }], 5298))
})

test('weekly registration shows the correct key slot only to its owner and cannot spend', async () => {
  const p = registration()
  const request = (code: string) => weeklyAccess(db, p, null, '', { action: 'login', code })
  for (const role of ['P01', 'P10', 'P09', 'V']) {
    await assert.rejects(request(`code-${role}`), /dedicated/)
    const other = login(p, `code-${role}`)
    assert(other)
    const { view } = await weeklyAccess(db, p, null, other)
    assert.equal(view.actor, null)
    assert.equal(view.slot, null)
  }
  const { view, setCookie } = await request('code-P02')
  assert(view.actor === 'P02' && 'weekly' in view)
  assert.equal(view.weekly?.agent?.approvalKey, undefined)
  assert.equal(view.weekly?.agent?.origin, p.standing?.origin)
  assert(setCookie)
  assert(setCookie.startsWith(`${weeklyCookieName}=`))
  assert.match(setCookie, /Path=\/; Secure; HttpOnly; SameSite=Strict/)
  const token = setCookie.split(';')[0].split('=')[1]
  const attempt = (action: string, actor = 'P02') => weeklyAccess(db, p, null, token, { action }, actor)
  await assert.rejects(attempt('weekly'), /dedicated/)
  const approvalKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey
    .export({ format: 'der', type: 'spki' }).toString('base64url')
  p.standing = { actor: 'P02', origin: 'https://private.example:8446', approvalKey }
  const active = await weeklyAccess(db, p, null, token)
  assert('weekly' in active.view && active.view.weekly?.challenge)
  assert.equal(active.view.weekly.agent?.approvalKey, approvalKey)
  for (const action of ['offer','publish','switch','grant','join','combine','create','close','confirm','practiceLineup'])
    await assert.rejects(attempt(action), /dedicated/)
  await assert.rejects(attempt('weekly', 'P01'), /dedicated/)
  await assert.rejects(attempt('weekly'), /schedule request/)
  await assert.rejects(weeklyAccess(db, p, null, token, null, 'P02'), /dedicated/)
  const out = await attempt('logout')
  assert.equal(out.view.actor, null)
  assert.match(out.setCookie ?? '', /Max-Age=0/)
})

test('the phone signs once, the worker runs without the phone and revocation releases the hold', async t => {
  const { p, ids, signed, view, drain, w } = await setup(t)
  assert(p.standing)
  p.standing.origin = 'https://private.example:8446'
  const token = login(p, 'code-P02')
  assert(token)
  const save = await signed('save', { terms: { ...terms, limit: '7.20' } })
  await assert.rejects(weeklyAccess(db, p, ids[1], token, save, owner), /dedicated/)
  await assert.rejects(weeklyAccess(db, p, null, token, save, 'V'), /dedicated/)
  const answer = await weeklyAccess(db, p, null, token, save, owner)
  assert.equal(answer.view.weeklyPhone, true)
  await assert.rejects(weeklyAccess(db, p, null, token, save, owner), /schedule changed/)
  await drain()
  assert.equal((await view()).held, '7.20')
  assert.equal(w.calls.size, 1)
  await weeklyAccess(db, p, null, token, await signed('revoke'), owner)
  await drain()
  assert.equal((await view()).held, '0.00')
  assert.equal(w.calls.size, 1)
})
