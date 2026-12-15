import assert from 'node:assert/strict'
import { test } from 'node:test'
import { command, createGame, render } from '../apps/web/server/payments/booking.ts'
import { identify, login } from '../apps/web/server/payments/config.ts'
import { apply } from '../apps/web/server/payments/engine.ts'
import { decode, encode } from '../apps/web/server/payments/journal.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { profile, wallets } from './wallet-fixture.ts'

test('a prepared session is bound to its identity, pool and current grant', () => {
  const p = profile()
  const session = login(p, 'code-P01')
  assert(session)
  assert.equal(identify(p, session), 'P01')
  assert.equal(identify(p, session.replace('P01', 'V')), null)
  assert.equal(identify(profile(), session), null)
  assert.equal(login(p, 'P01'), null)
  p.codes.P01 = '0'.repeat(64)
  assert.equal(identify(p, session), null)
})

test('a staged limit waits for the previous lock on its own channel before requesting more', async () => {
  const p = profile()
  const g = createGame(p, 'P01')
  const w = wallets()
  const now = Date.now()
  command(p, g, 'P01', { action: 'join', limit: '9.00', id: g.id, version: g.version }, true)
  const invoice = reserve(g, p, now)
  assert(invoice && invoice.op === 'invoice')
  finish(g, invoice, await dispatch(w.port, p, invoice), now)
  const send = reserve(g, p, now)
  assert(send && send.op === 'send')
  const observed = await dispatch(w.port, p, send)
  finish(g, send, { evidence: { status: 'pending', sender: 'Inflight', receiver: 'Open', fee: 0n } }, now)
  assert.equal(reserve(g, p, now), null)
  command(p, g, 'P02', { action: 'join', limit: '7.20', id: g.id, version: g.version }, true)
  const other = reserve(g, p, now)
  assert(other && other.leg.player === 'P02')
  finish(g, other, { failure: 'WALLET_UNAVAILABLE' }, now)
  const check = reserve(g, p, now + 1500)
  assert(check && check.op === 'observe' && check.a.hash === send.a.hash)
  finish(g, check, observed, now + 1500)
  const next = reserve(g, p, now + 1500)
  assert(next && next.op === 'invoice' && next.leg.amount === 80000000n)
  assert.equal(w.calls.size, 1)
})

test('lost send and settlement responses are reconciled by hash without a second debit', async () => {
  const p = profile()
  const w = wallets()
  let g = createGame(p, 'P01')
  const now = Date.now()
  command(p, g, 'P01', { action: 'join', limit: '7.20', id: g.id, version: g.version }, true)
  const invoice = reserve(g, p, now)
  assert(invoice)
  finish(g, invoice, await dispatch(w.port, p, invoice), now)
  assert(!encode(g).includes('test-only/'))
  const send = reserve(g, p, now)
  assert(send && send.op === 'send')
  const saved = encode(g)
  await dispatch(w.port, p, send)
  g = decode(saved)
  assert.equal(reserve(g, p, now), null)
  const check = reserve(g, p, now + 61000)
  assert(check && check.op === 'observe')
  finish(g, check, await dispatch(w.port, p, check), now + 61000)
  assert.equal(g.engine.legs[0].status, 'held')
  g.engine.legs[0].decision = 'settle'
  const settle = reserve(g, p, now + 61000)
  assert(settle && settle.op === 'settle')
  const sealed = encode(g)
  await dispatch(w.port, p, settle)
  g = decode(sealed)
  const recovery = reserve(g, p, now + 125000)
  assert(recovery && recovery.op === 'observe')
  finish(g, recovery, await dispatch(w.port, p, recovery), now + 125000)
  assert.equal(w.calls.size, 1)
  assert.equal(w.paid.size, 1)
  assert.equal(g.engine.legs[0].status, 'paid')
  assert.equal(g.engine.legs[1].kind, 'compensation')
})

test('withdrawn or expired authorisations cannot dispatch, and tampered amounts fail closed', () => {
  const p = profile()
  const g = createGame(p, 'P01')
  command(p, g, 'P02', { id: g.id, version: 1, action: 'join', limit: '9.00' }, true)
  const changed = decode(encode(g))
  changed.engine.legs[0].amount++
  assert.throws(() => reserve(changed, p, Date.now()), /approval/)
  const timed = decode(encode(g))
  assert.equal(reserve(timed, p, Date.parse(g.slot.deadline) + 1), null)
  assert.equal(timed.engine.state, 'unfilled')
  apply(g.engine, { type: 'leave', player: 'P02' })
  assert.equal(reserve(g, p, Date.now()), null)
  const me = render(g, 'P02', Date.now(), true)
  assert.equal(me.paid, '0.00')
  assert.equal(me.released, '0.00')
  assert.deepEqual(render(g, 'P01', Date.now(), true).proofs, [])
  assert(me.proofs.every(a => a.hash === null))
})

test('offline receipt cannot be claimed twice or counted before verification', async () => {
  const p = profile()
  const g = createGame(p, 'P01')
  const w = wallets()
  g.engine.legs.push({
    id: 'leg-1',
    kind: 'refund',
    amount: 180000000n,
    decision: 'settle',
    player: 'P01',
    status: 'new',
    dispatched: false,
  })
  const cmd = { id: g.id, action: 'claim', version: g.version } as const
  assert.throws(() => command(p, g, 'P02', cmd, true))
  command(p, g, 'P01', cmd, true)
  assert.throws(() => command(p, g, 'P01', cmd, true))
  w.failures.add('P01')
  const now = Date.now()
  const job = reserve(g, p, now)
  assert(job)
  finish(g, job, await dispatch(w.port, p, job), now)
  const v = render(g, 'P01', now, true)
  assert.equal(v.owed, '1.80')
  assert.equal(v.received, '0.00')
  assert(v.warning)
  assert.equal(w.calls.size, 0)
  w.failures.clear()
  for (let i = 1; i < 4; i++) {
    const next = reserve(g, p, now + i * 6000)
    assert(next)
    finish(g, next, await dispatch(w.port, p, next), now + i * 6000)
  }
  assert.equal(render(g, 'P01', now, true).received, '1.80')
  assert.equal(w.paid.size, 1)
})
