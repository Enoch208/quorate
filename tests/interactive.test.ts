import assert from 'node:assert/strict'
import { test } from 'node:test'
import { command, createGame, render } from '../apps/web/server/payments/booking.ts'
import { digest, identify, login, switchRole } from '../apps/web/server/payments/config.ts'
import { review } from '../apps/web/server/payments/interactive.ts'
import { check } from '../apps/web/server/payments/journal.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { profile, wallets } from './wallet-fixture.ts'

function isolated() {
  const p = profile()
  p.walletOrigin = 'http://127.0.0.1:18540'
  p.nodes.P10 = { key: digest('P10'), token: digest('gateway'), url: 'http://127.0.0.1:18541' }
  return p
}

test('switching roles requires a distinct local practice credential and preserves expiry', () => {
  const p = isolated()
  p.inventory = { mode: 'operator', practice: true, resource: 'North', timeZone: 'UTC', endsAt: p.slot.startsAt }
  p.practiceDigest = digest('desk')
  const ordinary = login(p, 'code-P10', true)
  const desk = login(p, 'desk', true)
  assert(ordinary && desk)
  assert.equal(login(p, 'desk'), null)
  assert.equal(identify(p, desk, false), null)
  assert.equal(identify(p, desk.replace('P01', 'V'), true), null)
  assert.equal(switchRole(p, ordinary, 'V', true), null)
  assert.equal(switchRole(p, `${ordinary}.practice`, 'V', true), null)
  assert.equal(switchRole(p, desk, 'P99', true), null)
  const token = switchRole(p, desk, 'V', true)
  assert(token)
  assert.equal(identify(p, token, true), 'V')
  assert.equal(token.split('.')[1], desk.split('.')[1])
  p.inventory.practice = false
  assert.equal(identify(p, token, true), null)
  assert.equal(login(p, 'desk', true), null)
  assert.equal(switchRole(p, desk, 'P01', true), null)
})

test('P10 cannot fall back to automatic sending, and can rejoin after a signed refusal', async t => {
  const p = isolated()
  const w = wallets()
  const g = createGame(p, 'P01')
  const join = () => command(p, g, 'P10', { id: g.id, action: 'join', version: g.version, limit: '7.20' }, true)
  join()
  const [a] = g.attempts
  assert.throws(() => check(p, g, g.engine.legs[0], { ...a, approval: undefined }))
  const status = ['pending', 'refused']
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: status.shift() }))
  const run = async (op: string, now = Date.now()) => {
    const job = reserve(g, p, now)
    assert(job)
    assert.equal(job.op, op)
    finish(g, job, await dispatch(w.port, p, job), now)
  }
  const view = (online = true) => review(p, g, render(g, 'P10', Date.now(), online), online)
  await run('invoice')
  assert(view().walletRequest?.url.startsWith(`${p.walletOrigin}/#`))
  assert.equal(view(false).walletRequest, undefined)
  await run('approval')
  assert.equal(a.approval?.status, 'pending')
  await run('approval', Date.now() + 2000)
  assert.equal(a.approval?.status, 'refused')
  assert.equal(view().walletRequest, undefined)
  await run('cancel')
  assert.equal(w.calls.size, 0)
  assert.equal(w.released.size, 1)
  assert(view().canJoin)
  join()
  await run('invoice')
  assert.notEqual(a.hash, g.attempts.at(-1)?.hash)
  assert(view().walletRequest)
})

test('approval alone never proves a hold and an unavailable signer cannot send', async t => {
  const p = isolated()
  const w = wallets()
  const g = createGame(p, 'P01')
  command(p, g, 'P10', { id: g.id, action: 'join', version: g.version, limit: '9.00' }, true)
  let offline = true
  t.mock.method(globalThis, 'fetch', async () => {
    if (offline) throw new Error('Offline')
    return Response.json({ status: 'approved' })
  })
  for (const op of ['invoice', 'approval', 'approval']) {
    const now = Math.max(Date.now(), g.attempts[0].next)
    const job = reserve(g, p, now)
    assert(job)
    assert.equal(job.op, op)
    finish(g, job, await dispatch(w.port, p, job), now)
    if (op === 'approval') offline = false
  }
  assert.equal(g.attempts[0].approval?.status, 'approved')
  assert.equal(w.calls.size, 0)
  assert.equal(render(g, 'P10', Date.now(), true).held, '0.00')
  assert.equal(g.attempts[1].stage, 'planned')
})
