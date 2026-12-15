import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { createFiber, testnetChain } from '../apps/web/server/fiber/index.ts'

const key = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const nodes = {
  P01: { key, url: 'http://127.0.0.1:8227/' },
  V: { key: `03${key.slice(2)}`, url: 'http://127.0.0.1:8228/' },
}
const hex = (value: bigint | number) => `0x${value.toString(16)}`
const secret = `0x${'ab'.repeat(32)}`
const hash = `0x${createHash('sha256').update(Buffer.from(secret.slice(2), 'hex')).digest('hex')}`
const now = 1_800_000_000_000

function setup(t: TestContext, reverse = false) {
  t.mock.method(Date, 'now', () => now)
  const from = reverse ? 'V' : 'P01'
  const to = reverse ? 'P01' : 'V'
  const transfer = { from, to, hash, amount: reverse ? 180_000_000n : 720_000_000n } as const
  const amount = hex(transfer.amount)
  const address = `fibt${transfer.amount}1testfixture`
  const attrs: Record<string, unknown>[] = [
    { expiry_time: '0x258' }, { feature: [] }, { final_htlc_minimum_expiry_delta: hex(9_600_000) },
    { hash_algorithm: 'sha256' }, { payee_public_key: nodes[to].key },
  ]
  const invoice = {
    currency: 'Fibt', amount, signature: '0a'.repeat(104),
    data: { payment_hash: hash, timestamp: hex(now), attrs },
  }
  const channel = {
    channel_id: `0x${'0a'.repeat(32)}`, channel_outpoint: `0x${'bb'.repeat(36)}`,
    state: { state_name: 'ChannelReady' }, is_public: false, is_one_way: false, enabled: true,
    funding_udt_type_script: null, local_balance: hex(2_000_000_000), remote_balance: hex(2_000_000_000),
  }
  const lock = {
    payment_hash: hash, amount, expiry: hex(now + 9_600_000), forwarding_channel_id: null, forwarding_tlc_id: null, id: '0x0',
  }
  const state = {
    sender: 'Missing', receiver: 'Missing', fee: '0x0', preimage: secret, offline: false, corruptParse: false,
    out: '', incoming: '', lost: '', settleNoop: false, settleResult: {} as unknown, peerKey: nodes[to].key,
  }
  const calls: { method: string; target: string; params: Record<string, unknown>[] }[] = []
  const count = (method: string) => calls.filter(call => call.method === method).length
  t.mock.method(globalThis, 'fetch', async (target: string, init: RequestInit) => {
    const { id, jsonrpc, params, method } = JSON.parse(String(init.body))
    calls.push({ method, target, params })
    const sender = target === nodes[from].url
    if (!sender && state.offline) throw new Error('offline')
    const missing = (message: string) => Response.json({ id, jsonrpc, error: { code: -32000, message } })
    const ok = (result: unknown) => {
      if (state.lost === method) throw new Error('reply lost')
      return Response.json({ id, jsonrpc, result })
    }
    const payment = () => ({ payment_hash: hash, status: state.sender, fee: state.fee,
      payment_preimage: state.sender === 'Success' ? state.preimage : null })
    const offer = () => ({ invoice_address: address, invoice, status: state.receiver })
    if (method === 'node_info') return ok({
      pubkey: sender ? nodes[from].key : state.peerKey, version: '0.11.0-rc2', chain_hash: testnetChain, tlc_min_value: '0x0',
    })
    if (method === 'list_channels') {
      const stage = sender ? state.out : state.incoming
      const status = sender ? { Outbound: stage } : { Inbound: stage }
      return ok({ channels: [{ ...channel, pubkey: nodes[sender ? to : from].key,
        offered_tlc_balance: sender && stage && stage !== 'RemoveAckConfirmed' ? amount : '0x0',
        received_tlc_balance: !sender && stage && stage !== 'RemoveAckConfirmed' ? amount : '0x0',
        pending_tlcs: stage ? [{ ...lock, status }] : [],
      }] })
    }
    if (method === 'get_payment') return state.sender === 'Missing'
      ? missing(`InvalidParameter: Payment session not found: PaymentSessionKey { payment_hash: Hash256(${hash}), upstream_tlc_key: None }`)
      : ok(payment())
    if (method === 'get_invoice') return state.receiver === 'Missing' ? missing('invoice not found') : ok(offer())
    if (method === 'new_invoice') {
      state.receiver = 'Open'
      return ok({ invoice, invoice_address: address })
    }
    if (method === 'parse_invoice') return ok({ invoice: state.corruptParse ? { ...invoice, amount: '0x1' } : invoice })
    if (method === 'send_payment') {
      Object.assign(state, { sender: 'Inflight', receiver: 'Received', out: 'Committed', incoming: 'Committed' })
      return ok(payment())
    }
    if (method === 'settle_invoice') {
      if (!state.settleNoop) Object.assign(state, { sender: 'Success', receiver: 'Paid', out: '', incoming: '' })
      return ok(state.settleResult)
    }
    if (method === 'cancel_invoice') {
      if (state.sender !== 'Missing') state.sender = 'Failed'
      Object.assign(state, { receiver: 'Cancelled', out: '', incoming: '' })
      return ok(offer())
    }
    throw new Error('unexpected method')
  })
  const port = createFiber(nodes, testnetChain)
  return { port, transfer, state, lock, channel, calls, invoice, attrs, address, count }
}

test('an unexpected settlement response is reconciled against the original payment', async t => {
  const { port, transfer, state, count, address } = setup(t)
  await port.invoice(transfer)
  await port.send(transfer, address)
  state.settleResult = { status: 'Paid' }
  await assert.rejects(port.settle(transfer, secret), /FIBER_SETTLE_RESPONSE/)
  assert.equal((await port.observe(transfer)).status, 'paid')
  await port.settle(transfer, secret)
  assert.equal(count('settle_invoice'), 1)
  assert.equal(count('send_payment'), 1)
})

for (const reverse of [false, true]) {
  test(`a ${reverse ? 'refund' : 'contribution'} requires both wallets and a committed direct lock`, async t => {
    const { port, transfer, state, calls, count, address } = setup(t, reverse)
    const { from, to, amount } = transfer
    await port.ready(from, to, amount)
    assert.equal((await port.snapshot(from, to)).sender.local, 2_000_000_000n)
    assert.equal(await port.invoice(transfer), address)
    assert.equal((await port.observe(transfer)).status, 'open')
    await port.send(transfer, address)
    assert.deepEqual(calls.find(call => call.method === 'send_payment'), {
      method: 'send_payment', target: nodes[from].url,
      params: [{ invoice: address, target_pubkey: nodes[to].key, payment_hash: hash, amount: hex(amount), max_fee_amount: '0x0' }],
    })
    assert.equal(calls.find(call => call.method === 'new_invoice')?.target, nodes[to].url)
    assert.equal(calls.find(call => call.method === 'parse_invoice')?.target, nodes[from].url)
    assert.deepEqual(await port.observe(transfer), {
      status: 'held', sender: 'Inflight', receiver: 'Received', fee: 0n, marginMs: 9_600_000,
    })
    state.settleNoop = true
    await port.settle(transfer, secret)
    assert.equal((await port.observe(transfer)).status, 'held')
    state.settleNoop = false
    state.lost = 'settle_invoice'
    await assert.rejects(port.settle(transfer, secret), /FIBER_UNREACHABLE/)
    const resumed = createFiber(nodes, testnetChain)
    assert.equal((await resumed.observe(transfer)).status, 'paid')
    await resumed.settle(transfer, secret)
    await assert.rejects(resumed.cancel(transfer), /FIBER_NOT_CANCELLABLE/)
    assert.equal(count('settle_invoice'), 2)
    assert.equal(count('cancel_invoice'), 0)
    assert.equal(count('send_payment'), 1)
    state.preimage = hash
    assert.equal((await port.observe(transfer)).status, 'unknown')
  })
}

test('missing replies recover by original hash and a release requires cleared locks', async t => {
  const { port, transfer, state, address, count } = setup(t)
  state.lost = 'new_invoice'
  assert.equal(await port.invoice(transfer), address)
  assert.equal(await port.invoice(transfer), address)
  assert.equal(count('new_invoice'), 1)
  state.lost = 'send_payment'
  await assert.rejects(port.send(transfer, address), /FIBER_UNREACHABLE/)
  await assert.rejects(port.send(transfer, address), /FIBER_ALREADY_SENT/)
  state.lost = 'cancel_invoice'
  await assert.rejects(port.cancel(transfer), /FIBER_UNREACHABLE/)
  state.incoming = 'LocalRemoved'
  assert.equal((await port.observe(transfer)).status, 'unknown')
  state.incoming = 'RemoveAckConfirmed'
  assert.equal((await port.observe(transfer)).status, 'released')
  state.incoming = ''
  assert.equal((await port.observe(transfer)).status, 'released')
  await port.cancel(transfer)
  assert.equal(count('cancel_invoice'), 1)
  assert.equal(count('send_payment'), 1)
  state.sender = 'Missing'
  assert.equal((await port.observe(transfer)).status, 'unknown')
  assert.equal((await port.observe(transfer)).inactive, true)
  state.incoming = 'Committed'
  assert.equal((await port.observe(transfer)).inactive, undefined)
  assert.equal((await port.observe(transfer)).sender, 'Unknown')
})

test('a missing identity, unsafe invoice or insufficient balance blocks the send', async t => {
  const { port, transfer, state, address, count, attrs, invoice, channel } = setup(t)
  await port.invoice(transfer)
  const send = () => port.send(transfer, address)
  state.peerKey = key
  await assert.rejects(send, /FIBER_IDENTITY/)
  state.peerKey = nodes.V.key
  state.corruptParse = true
  await assert.rejects(send, /FIBER_INVOICE_MISMATCH/)
  state.corruptParse = false
  await assert.rejects(port.send(transfer, 'different-address'), /FIBER_ADDRESS/)
  attrs.push({ trampoline_route_hint: key })
  await assert.rejects(send, /FIBER_INVOICE_FEATURE/)
  attrs.pop()
  attrs[4].payee_public_key = key
  await assert.rejects(send, /FIBER_PAYEE/)
  attrs[4].payee_public_key = nodes.V.key
  invoice.data.timestamp = hex(now - 601_000)
  await assert.rejects(send, /FIBER_INVOICE_EXPIRED/)
  invoice.data.timestamp = hex(now)
  channel.local_balance = channel.remote_balance = '0x1'
  await assert.rejects(send, /FIBER_LIQUIDITY/)
  invoice.signature = ''
  await assert.rejects(send, /FIBER_SIGNATURE/)
  assert.equal(count('send_payment'), 0)
})

test('unverified, short, inconsistent or offline transfers cannot expose the secret', async t => {
  const { port, transfer, state, address, lock, count } = setup(t, true)
  await port.invoice(transfer)
  const settle = () => port.settle(transfer, secret)
  await assert.rejects(settle, /FIBER_NOT_SETTLEABLE/)
  await port.send(transfer, address)
  await assert.rejects(port.settle(transfer, hash), /FIBER_PREIMAGE/)
  state.incoming = 'RemoteAnnounced'
  await assert.rejects(settle, /FIBER_NOT_SETTLEABLE/)
  await assert.rejects(port.cancel(transfer), /FIBER_NOT_CANCELLABLE/)
  state.incoming = 'Committed'
  lock.expiry = hex(now + 300_000)
  await assert.rejects(settle, /FIBER_NOT_SETTLEABLE/)
  state.fee = '0x1'
  assert.equal((await port.observe(transfer)).status, 'unknown')
  state.fee = '0x0'
  state.offline = true
  assert.equal((await port.observe(transfer)).status, 'unknown')
  await assert.rejects(port.cancel(transfer), /FIBER_UNREACHABLE/)
  assert.equal(count('settle_invoice') + count('cancel_invoice'), 0)
})
