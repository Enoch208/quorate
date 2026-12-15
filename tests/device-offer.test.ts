import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFiber, testnetChain } from '../apps/web/server/fiber/index.ts'
import { command, createGame, render } from '../apps/web/server/payments/booking.ts'
import { digest } from '../apps/web/server/payments/config.ts'
import { review } from '../apps/web/server/payments/interactive.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { profile, wallets } from './wallet-fixture.ts'

const key = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const nodes = {
  P10: { key, url: 'http://127.0.0.1:18541', token: digest('test') },
  V: { key: `03${key.slice(2)}`, url: 'http://127.0.0.1:18545' },
}

function setup(actor = 'P10', device = true) {
  const p = {
    ...profile(), nodes, device, phoneOrigin: 'https://invite.example.invalid:8443',
    walletOrigin: 'https://device.example.invalid:8444',
  }
  const g = createGame(p, 'P01')
  command(p, g, actor, { id: g.id, action: 'join', version: 1, limit: '7.20' }, true)
  const job = reserve(g, p, Date.now())
  assert(job?.op === 'invoice')
  return { p, g, job }
}

test('the venue can issue a signed invoice while P10 is offline, but approval alone cannot count as a hold', async t => {
  const { p, g, job } = setup()
  const port = createFiber(nodes, testnetChain)
  const hash = job.a.hash
  const amount = `0x${job.leg.amount.toString(16)}`
  const address = `fibt${job.leg.amount}1test`
  const attrs = [
    { expiry_time: '0x258' }, { feature: [] }, { final_htlc_minimum_expiry_delta: '0x927c00' },
    { hash_algorithm: 'sha256' }, { payee_public_key: nodes.V.key },
  ]
  const invoice = {
    currency: 'Fibt', amount, signature: '0a'.repeat(104),
    data: { payment_hash: hash, timestamp: `0x${Date.now().toString(16)}`, attrs },
  }
  let issued = 0
  let deviceReads = 0
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url) === `${nodes.P10.url}/decision/${hash}`) return Response.json({ status: 'approved' })
    const { id, jsonrpc, method, params } = JSON.parse(String(init.body))
    calls.push(method)
    if (new URL(url).origin === nodes.P10.url) {
      deviceReads++
      throw new Error('Offline')
    }
    assert.equal(new URL(url).origin, nodes.V.url)
    const ok = (result: unknown) => Response.json({ id, jsonrpc, result })
    if (method === 'node_info') return ok({
      version: '0.11.0-rc2', chain_hash: testnetChain, pubkey: nodes.V.key, tlc_min_value: '0x0',
    })
    if (method === 'get_invoice') return issued ? ok({ invoice_address: address, invoice, status: 'Open' })
      : Response.json({ id, jsonrpc, error: { code: -32000, message: 'invoice not found' } })
    if (method === 'new_invoice') {
      assert.equal(params[0].payment_hash, hash)
      assert.equal(params[0].amount, amount)
      assert(!('payment_preimage' in params[0]))
      issued++
      return ok({ invoice_address: address, invoice })
    }
    if (method === 'parse_invoice') return ok({ invoice })
    throw new Error('Unexpected RPC')
  })
  const invalid = { ...job, a: { ...job.a, approval: undefined } }
  assert.equal((await dispatch(port, p, invalid)).failure, 'SIGNER_REQUIRED')
  assert(port.offer)
  for (const [from, to] of [['P01', 'V'], ['V', 'P10']]) {
    await assert.rejects(port.offer({ from, to, amount: job.leg.amount, hash }), /FIBER_DEVICE_OFFER/)
  }
  assert.equal(calls.length, 0)
  const result = await dispatch(port, p, job)
  assert(result.address)
  assert.equal(issued, 1)
  assert.equal(deviceReads, 0)
  finish(g, job, result, Date.now())
  const view = () => review(p, g, render(g, 'P10', Date.now(), true), true)
  assert(view().walletRequest)
  assert.equal(view().held, '0.00')
  const next = reserve(g, p, Date.now())
  assert(next?.op === 'approval')
  finish(g, next, await dispatch(port, p, next), Date.now())
  assert(deviceReads > 0)
  assert.equal(view().held, '0.00')
  assert.equal(view().paid, '0.00')
  assert.equal(view().count, 0)
  assert(!calls.includes('send_payment'))
})

test('hosted approvals and all other players still require a live channel before invoicing', async () => {
  for (const sample of [setup('P10', false), setup('P01')]) {
    const { p, job } = sample
    const w = wallets()
    w.failures.add(job.leg.player)
    let offers = 0
    const result = await dispatch({ ...w.port, offer: async transfer => {
      offers++
      return w.port.invoice(transfer)
    } }, p, job)
    assert.equal(result.failure, 'WALLET_UNAVAILABLE')
    assert.equal(offers, 0)
  }
})
