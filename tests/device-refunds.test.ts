import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { approvedCall } from '../apps/web/server/device/bridge.ts'
import { createFiber, testnetChain } from '../apps/web/server/fiber/index.ts'
import { verifySecret } from '../apps/web/server/fiber/invoice.ts'
import { createGame, render } from '../apps/web/server/payments/booking.ts'
import { digest, identify, login, readProfile } from '../apps/web/server/payments/config.ts'
import { add } from '../apps/web/server/payments/engine-model.ts'
import { check, decode, encode, grant } from '../apps/web/server/payments/journal.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { phoneOrigins } from '../apps/web/server/phone/index.ts'
import { profile, wallets } from './wallet-fixture.ts'

const local = 'http://127.0.0.1:18541'
const phoneOrigin = 'https://invite.example.invalid:8443'
const walletOrigin = 'https://device.example.invalid:8444'

test('device profiles require dedicated HTTPS origins and private gateway and cannot reuse hosted wallet sessions', t => {
  const dir = mkdtempSync(join(tmpdir(), 'quorate-device-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test-profile.json')
  const { nodes, codes, key } = profile()
  for (const [id, node] of Object.entries(nodes)) node.key = `02${digest(id)}`
  nodes.P10.url = local
  nodes.P10.token = digest('gateway')
  const settings = {
    nodes, codes, key: key.toString('hex'), database: 'postgres:///test', chain: testnetChain,
    operatorDesk: true, phoneOrigin, walletOrigin,
  }
  const read = (patch: object) => {
    writeFileSync(path, JSON.stringify({ ...settings, device: true, ...patch }), { mode: 0o600 })
    return readProfile(path)
  }
  const device = read({})
  const signer = read({ device: undefined })
  assert.equal(device.device, true)
  assert.notEqual(signer.pool, device.pool)
  const session = login(signer, 'code-P01')
  assert(session)
  assert.equal(identify(device, session), null)
  assert.equal(login(device, 'code-P10', true), null)
  assert.deepEqual(phoneOrigins([device], 5240), [phoneOrigin])
  assert.deepEqual(phoneOrigins([signer], 5240, 5250), [phoneOrigin, walletOrigin])
  assert.throws(() => phoneOrigins([signer], 5240))
  assert.throws(() => phoneOrigins([device, signer], 5240, 5250))
  for (const patch of [
    { device: false }, { device: 'true' }, { phoneOrigin: undefined }, { walletOrigin: local },
    { phoneOrigin: walletOrigin }, { phoneOrigin: 'http://invite.example.invalid' },
    { nodes: { ...nodes, P10: { ...nodes.P10, token: undefined } } },
    { nodes: { ...nodes, P10: { ...nodes.P10, url: 'https://gateway.example.invalid:8445' } } },
  ]) assert.throws(() => read(patch))
})

test('only the device refund gateway receives a verified preimage and strips the redundant hash before the SDK', async t => {
  const key = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
  const nodes = {
    P10: { key, url: local, token: digest('test') },
    V: { key: `03${key.slice(2)}`, url: 'http://127.0.0.1:18545' },
  }
  const secret = `0x${'ab'.repeat(32)}`
  const hash = `0x${createHash('sha256').update(Buffer.from(secret.slice(2), 'hex')).digest('hex')}`
  const transfer = { from: 'V', to: 'P10', amount: 180_000_000n, hash }
  const attrs = [
    { expiry_time: '0x258' }, { feature: [] }, { final_htlc_minimum_expiry_delta: '0x927c00' },
    { hash_algorithm: 'sha256' }, { payee_public_key: key },
  ]
  const invoice = {
    currency: 'Fibt', amount: `0x${transfer.amount.toString(16)}`, signature: '0a'.repeat(104),
    data: { payment_hash: hash, timestamp: `0x${Date.now().toString(16)}`, attrs },
  }
  const address = 'fibt1800000001test'
  let issued = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { id, jsonrpc, params, method } = JSON.parse(String(init.body))
    const ok = (result: unknown) => Response.json({ id, jsonrpc, result })
    const device = new URL(url).origin === local
    if (method === 'node_info') return ok({
      pubkey: device ? key : nodes.V.key, version: '0.11.0-rc2', chain_hash: testnetChain, tlc_min_value: '0x0',
    })
    if (method === 'get_invoice') return issued ? ok({ invoice_address: address, invoice, status: 'Open' })
      : Response.json({ id, jsonrpc, error: { code: -32000, message: 'invoice not found' } })
    if (method === 'new_invoice') {
      assert(device)
      assert.equal(params[0].payment_hash, hash)
      const args = approvedCall(method, params[0])
      assert('payment_preimage' in args && args.payment_preimage === secret)
      assert(!('payment_hash' in args))
      issued++
      throw new Error('Receipt lost after invoice creation')
    }
    if (method === 'parse_invoice') return ok({ invoice })
    throw new Error('Unexpected RPC')
  })
  const port = createFiber(nodes, testnetChain)
  await assert.rejects(() => port.invoice({ ...transfer, from: 'P10', to: 'V' }, secret), /FIBER_DEVICE_REFUND/)
  await assert.rejects(() => port.invoice(transfer, `0x${'ff'.repeat(32)}`), /FIBER_PREIMAGE/)
  assert.equal(await port.invoice(transfer, secret), address)
  assert.equal(await port.invoice(transfer, secret), address)
  assert.equal(issued, 1)
})

for (const kind of ['refund', 'compensation'] as const) {
  test(`device ${kind} waits through a disconnect and an in-flight lock, then reconciles once without a settle call`, async () => {
    const p = { ...profile(), walletOrigin, phoneOrigin, device: true }
    let g = createGame(p, 'P01')
    const id = add(g.engine, 'P10', kind, 180_000_000n)
    const leg = g.engine.legs.find(item => item.id === id)
    assert(leg)
    grant(p, g, leg)
    const w = wallets()
    let online = false
    let paid = false
    let invoices = 0
    const port = {
      ...w.port,
      invoice: async (transfer: Parameters<typeof w.port.invoice>[0], secret?: string) => {
        assert(secret)
        verifySecret(secret, transfer)
        invoices++
        return w.port.invoice(transfer)
      },
      observe: async (transfer: Parameters<typeof w.port.observe>[0]) => {
        if (!online) throw new Error('Device disconnected')
        if (paid) return { status: 'paid' as const, sender: 'Success', receiver: 'Paid', fee: 0n }
        return w.port.observe(transfer)
      },
    }
    const view = () => render(g, 'P10', Date.now(), true)
    const run = async (expected: string) => {
      const now = Math.max(Date.now(), g.attempts[0].next)
      const job = reserve(g, p, now)
      assert(job)
      assert.equal(job.op, expected)
      finish(g, job, await dispatch(port, p, job), now)
      g = decode(encode(g))
    }
    await run('invoice')
    await run('send')
    assert.equal(view().received, '0.00')
    assert.equal(view().owed, '1.80')
    assert.equal(view().canClaim, false)
    online = true
    await run('observe')
    assert.equal(g.engine.legs[0].status, 'pending')
    assert.equal(view().received, '0.00')
    paid = true
    await run('observe')
    assert.equal(view().received, '1.80')
    assert.equal(view().owed, '0.00')
    assert.equal(w.calls.size, 1)
    assert.equal(invoices, 1)
    assert.equal(reserve(g, p, Date.now()), null)
    assert.throws(() => check({ ...p, pool: 'other' }, g, leg, g.attempts[0]))
  })
}
