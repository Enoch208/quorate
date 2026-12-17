import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FiberError } from '../apps/web/server/fiber/rpc.ts'
import { command, createGame, render } from '../apps/web/server/payments/booking.ts'
import { add } from '../apps/web/server/payments/engine-model.ts'
import { decode, encode, grant } from '../apps/web/server/payments/journal.ts'
import type { Observation } from '../apps/web/server/payments/port.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { profile, wallets } from './wallet-fixture.ts'

test('a refund survives lost outbound liquidity and a restart with a single transfer', async () => {
  const p = profile()
  let g = createGame(p, 'P01')
  add(g.engine, 'P01', 'refund', 180000000n)
  const w = wallets()
  const claim = () => command(p, g, 'P01', { action: 'claim', id: g.id, version: g.version }, true)
  claim()
  const original = g.attempts[0].hash
  const ready = w.port.ready
  w.port.ready = async () => { throw new FiberError('FIBER_LIQUIDITY') }
  let now = Date.now()
  const step = async (op: string) => {
    now = Math.max(now, g.attempts[0].next)
    const job = reserve(g, p, now)
    assert(job)
    assert.equal(job.op, op)
    assert.equal(job.a.hash, original)
    finish(g, job, await dispatch(w.port, p, job), now)
  }
  for (let i = 0; i < 2; i++) {
    await step('invoice')
    g = decode(encode(g))
    assert.equal(g.attempts[0].failure, 'FIBER_LIQUIDITY')
    const receipt = render(g, 'P01', now, true)
    assert.equal(receipt.owed, '1.80')
    assert.equal(receipt.received, '0.00')
    assert.throws(claim)
    assert.equal(w.calls.size, 0)
  }
  w.port.ready = ready
  await step('invoice')
  await step('send')
  await step('settle')
  assert.equal(render(g, 'P01', now, true).received, '1.80')
  assert.equal(render(g, 'P01', now, true).owed, '0.00')
  assert.deepEqual([...w.paid.keys()], [original])
  assert.equal(w.calls.size, 1)
  assert.throws(claim)
})

async function interrupted() {
  const p = { ...profile(), device: true, phoneOrigin: 'https://test.invalid', walletOrigin: 'https://wallet.invalid' }
  let g = createGame(p, 'P01')
  add(g.engine, 'P10', 'refund', 100000000n)
  const w = wallets()
  grant(p, g, g.engine.legs[0])
  let now = Date.now()
  const start = (op: string) => {
    now = Math.max(now, g.attempts.at(-1)?.next ?? 0)
    const job = reserve(g, p, now)
    assert(job)
    assert.equal(job.op, op)
    return job
  }
  const run = async (op: string, evidence?: Observation) => {
    const job = start(op)
    finish(g, job, evidence ? { evidence } : await dispatch(w.port, p, job), now)
  }
  await run('invoice')
  const original = start('send')
  // Crash after the durable write but before the RPC. Nobody knows whether it ran.
  g = decode(encode(g))
  assert.equal(reserve(g, p, now + 59999), null)
  now += 60001
  const receipt = () => render(g, 'P10', now, true)
  const claim = () => command(p, g, 'P10', { action: 'claim', id: g.id, version: g.version }, true)
  return { g, w, original, run, receipt, claim }
}
const expired: Observation = { sender: 'Missing', receiver: 'Expired', status: 'unknown', fee: 0n, inactive: true }
const paid: Observation = { sender: 'Success', receiver: 'Paid', status: 'paid', fee: 0n }

test('an interrupted refund stays due until proof of inactivity and an explicit fresh claim', async () => {
  const { g, w, run, original, receipt, claim } = await interrupted()
  for (const evidence of [
    { ...expired, inactive: undefined },
    { ...expired, inactive: undefined, receiver: 'Open', status: 'open' as const },
    { ...expired, inactive: undefined, sender: 'Unknown' },
  ]) {
    await run('observe', evidence)
    assert.equal(receipt().owed, '1.00')
    assert.equal(receipt().canClaim, false)
    assert.throws(claim)
  }
  await run('observe', expired)
  assert(receipt().canClaim)
  assert.equal(receipt().received, '0.00')
  assert.equal(w.calls.size, 0)
  claim()
  assert.throws(claim)
  assert.equal(g.attempts.length, 2)
  assert.notEqual(g.attempts[1].hash, original.a.hash)
  await run('invoice')
  await run('send')
  await run('observe', paid)
  assert.equal(w.calls.size, 1)
  assert.equal(receipt().owed, '0.00')
  assert.equal(receipt().received, '1.00')
  assert.throws(claim)
})

test('an observed transfer can never be reopened by a contradictory missing sender', async () => {
  const { w, run, receipt, claim } = await interrupted()
  await run('observe', { sender: 'Inflight', receiver: 'Received', status: 'held', fee: 0n })
  await run('observe', { sender: 'Missing', receiver: 'Open', status: 'open', fee: 0n })
  await run('observe', expired)
  assert.equal(receipt().owed, '1.00')
  assert.throws(claim)
  await run('observe', paid)
  assert.equal(receipt().received, '1.00')
  assert.equal(w.calls.size, 0)
  assert.throws(claim)
})
