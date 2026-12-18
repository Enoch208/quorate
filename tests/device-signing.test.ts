import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { test, type TestContext } from 'node:test'
import { approvedCall, bridge } from '../apps/web/server/device/bridge.ts'
import { observe } from '../apps/web/server/device/node.ts'
import type { WalletRequest } from '../apps/web/server/signer/request.ts'

const hooks = registerHooks({
  resolve(name, context, next) {
    return next(name === './node.js' && context.parentURL?.endsWith('/device/review.ts') ? './node.ts' : name, context)
  },
})
const { review, steps, verifyInvoice } = await import('../apps/web/server/device/review.ts')
hooks.deregister()

const now = 1_800_000_000_000
const venue = `02${'bc'.repeat(32)}`
const game = '12'.repeat(24)
const key = `approved/${game}`
const hash = (digit: string) => `0x${digit.repeat(64)}`
const units = (amount: string) => BigInt(amount.replace('.', '')) * 1_000_000n
const hex = (value: bigint | number) => `0x${value.toString(16)}`

function quote(amount = '7.20', digit = 'a', limit = '9.00', late = false): WalletRequest {
  return {
    actor: 'P10', game, payee: venue, hash: hash(digit), amount, limit, late, until: now + 90_000,
    invoice: `fibt${units(amount)}1fixture`,
    slot: {
      venue: 'Training pitch', total: '72.00',
      startsAt: new Date(now + 3_600_000).toISOString(), deadline: new Date(now + 60_000).toISOString(),
    },
  }
}

function invoice(request: WalletRequest) {
  const attrs = [
    { expiry_time: '0x258' }, { feature: [] }, { final_htlc_minimum_expiry_delta: hex(9_600_000) },
    { hash_algorithm: 'sha256' }, { payee_public_key: request.payee },
  ]
  return {
    currency: 'Fibt', amount: hex(units(request.amount)), signature: '0a'.repeat(104),
    data: { timestamp: hex(now), payment_hash: request.hash, attrs },
  }
}

function wallet(t: TestContext) {
  t.mock.method(Date, 'now', () => now)
  const journal = new Map<string, string>()
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (id: string) => journal.get(id) ?? null,
    setItem: (id: string, value: string) => journal.set(id, value),
  } })
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const sends: Record<string, string>[] = []
  const decisions: string[] = []
  const state = { request: quote(), recorded: true, lost: false, reviewed: false }
  const channel = {
    pubkey: venue, is_public: false, is_one_way: false, funding_udt_type_script: null,
    enabled: true, state: { state_name: 'ChannelReady' }, local_balance: hex(900_000_000n), offered_tlc_balance: '0x0',
  }
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(init.method, 'POST')
    const body = JSON.parse(String(init.body))
    assert.equal(body.link, 'test-link')
    if (path === '/review') return Response.json(state.reviewed ? { decision: 'approved' } : { request: state.request })
    assert.equal(path, '/decision')
    decisions.push(body.decision)
    return Response.json({ recorded: state.recorded })
  })
  const node = {
    listChannels: async () => ({ channels: [channel] }),
    parseInvoice: async () => ({ invoice: invoice(state.request) }),
    getPayment: async () => ({ status: 'Success', fee: '0x0', payment_hash: hash('a'), payment_preimage: hash('e') }),
    sendPayment: async (data: Record<string, string>) => {
      sends.push(data)
      assert(journal.get(key)?.includes(data.payment_hash))
      if (state.lost) throw new Error('Response lost')
      return { status: 'Inflight', fee: '0x0', payment_hash: data.payment_hash }
    },
  } as unknown as Parameters<typeof review>[0]
  const open = () => review(node, venue, 'test-link')
  async function act(approve = true) {
    const prompt = await open()
    assert(prompt)
    return prompt.act(approve)
  }
  return { state, node, channel, sends, decisions, journal, open, act }
}

test('the device verifies every signed field, payment window and slice before consent', t => {
  t.mock.method(Date, 'now', () => now)
  const request = quote()
  const amount = steps(request, venue, [])
  const valid = invoice(request)
  verifyInvoice(request, amount, valid)
  for (const change of [{ payee: 'other' }, { amount: '9.00' }, { hash: 'unknown' }, { until: now }, { invoice: 'fibb' }])
    assert.throws(() => steps({ ...request, ...change }, venue, []))
  const { data } = valid
  for (const change of [
    { currency: 'Fibb' }, { amount: hex(amount + 1n) }, { signature: '' },
    { data: { ...data, payment_hash: hash('b') } }, { data: { ...data, timestamp: hex(now - 595_000) } },
    { data: { ...data, timestamp: hex(now + 30_001) } }, { data: { ...data, attrs: [...data.attrs, { feature: [] }] } },
  ]) assert.throws(() => verifyInvoice(request, amount, { ...valid, ...change }))
  const altered = [{ expiry_time: '0x1' }, { feature: [1] }, { final_htlc_minimum_expiry_delta: '0x0' },
    { hash_algorithm: 'ckb_hash' }, { payee_public_key: 'other' }]
  altered.forEach((field, index) => {
    const attrs = data.attrs.map((value, i) => i === index ? field : value)
    assert.throws(() => verifyInvoice(request, amount, { ...valid, data: { ...data, attrs } }))
  })
})

test('only the approved sequence can reach the fixed cap and each submission uses a zero fee', async t => {
  const { state, sends, act } = wallet(t)
  for (const request of [quote(), quote('0.80', 'b'), quote('1.00', 'c')]) {
    state.request = request
    await act()
    assert.deepEqual(sends.at(-1), {
      invoice: request.invoice, payment_hash: request.hash, target_pubkey: venue,
      max_fee_amount: '0x0', amount: hex(units(request.amount)),
    })
  }
  state.request = quote('1.00', 'd')
  await assert.rejects(() => act())
  assert.equal(sends.reduce((total, item) => total + BigInt(item.amount), 0n), 900_000_000n)
})

test('a different limit, late-entry mode, changed slot or malformed journal cannot authorise an additional slice', async t => {
  const { state, sends, act, journal } = wallet(t)
  state.request = quote('7.20', 'a', '7.20')
  await act()
  state.request = quote('0.80', 'b')
  await assert.rejects(() => act())
  journal.clear()
  state.request = quote('9.00', 'c', '9.00', true)
  await act()
  state.request = quote('0.80', 'd')
  await assert.rejects(() => act())
  journal.clear()
  state.request = quote()
  await act()
  state.request = quote('0.80', 'e')
  state.request.slot.venue = 'Changed pitch'
  await assert.rejects(() => act())
  state.request = quote('0.80', 'e')
  const terms = JSON.stringify(['9.00', venue, false, state.request.slot])
  for (const value of [[hash('a')], { terms, hashes: ['invalid'] }, { terms, hashes: [hash('a'), hash('a')] }]) {
    if ('hashes' in value && value.hashes.length === 2) state.request = quote('1.00', 'e')
    journal.set(key, JSON.stringify(value))
    await assert.rejects(() => act())
  }
  assert.equal(sends.length, 3)
})

test('refusal, missing acknowledgement, unready channels and insufficient spendable balance prevent a payment', async t => {
  const { act, sends, decisions, channel, state, open } = wallet(t)
  await act(false)
  assert.deepEqual(decisions, ['refused'])
  state.recorded = false
  await assert.rejects(() => act())
  state.recorded = true
  const prompt = await open()
  assert(prompt)
  channel.offered_tlc_balance = hex(180_000_001)
  await assert.rejects(() => prompt.act(true))
  channel.offered_tlc_balance = '0x0'
  const original = { ...channel }
  for (const changed of [{ is_one_way: true }, { is_public: true }, { pubkey: 'other' }, { enabled: false },
    { state: { state_name: 'NegotiatingFunding' } }, { funding_udt_type_script: {} }]) {
    Object.assign(channel, original, changed)
    await assert.rejects(() => open())
  }
  assert.equal(sends.length, 0)
})

test('a lost reply cannot resend the original hash after reopening the approval', async t => {
  const { act, sends, open, state } = wallet(t)
  state.lost = true
  await assert.rejects(() => act(), /Response lost/)
  await assert.rejects(() => open())
  state.request = quote('0.80', 'a')
  await assert.rejects(() => open())
  assert.equal(sends.length, 1)
  state.reviewed = true
  assert.equal(await open(), undefined)
})

test('disconnecting during consent prevents spending before and after the decision is recorded', async t => {
  const { open, sends, decisions, journal } = wallet(t)
  const first = await open()
  assert(first)
  await assert.rejects(() => first.act(true, () => false))
  assert.deepEqual(decisions, [])
  const second = await open()
  assert(second)
  let checks = 0
  await assert.rejects(() => second.act(true, () => ++checks === 1))
  assert.deepEqual(decisions, ['approved'])
  assert.equal(sends.length, 0)
  assert.equal(journal.size, 0)
})

test('the bridge drops stale control sockets and rejects outstanding reads before a new session', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const link = bridge()
  function connect() {
    const outgoing: string[] = []
    const socket = Object.assign(new EventEmitter(), {
      readyState: 1,
      close: t.mock.fn(),
      ping: t.mock.fn(),
      send: (s: string) => outgoing.push(s),
      terminate: () => socket.emit('close'),
    })
    link.connect(socket as unknown as Parameters<typeof link.connect>[0])
    return { socket, outgoing }
  }
  const { socket, outgoing } = connect()
  const challenge = `check:${crypto.randomUUID()}`
  socket.emit('message', challenge)
  assert.deepEqual(outgoing, [challenge])
  assert.equal(connect().socket.close.mock.callCount(), 1)
  t.mock.timers.tick(10_000)
  assert.equal(socket.ping.mock.callCount(), 1)
  socket.emit('pong')
  t.mock.timers.tick(10_000)
  const pending = link.ask('node_info', {})
  t.mock.timers.tick(10_000)
  await assert.rejects(pending, /Device unavailable/)
  assert.throws(() => link.ask('node_info', {}))
  const next = connect()
  const read = link.ask('node_info', {})
  next.socket.emit('message', JSON.stringify({ id: JSON.parse(next.outgoing[0]).id, result: 'ready' }))
  assert.equal(await read, 'ready')
  link.close()
})

test('changed terms, stale approvals and double-clicks cannot submit a second payment', async t => {
  const { open, sends, decisions } = wallet(t)
  const altered = await open()
  assert(altered)
  altered.request.limit = '8.00'
  await assert.rejects(() => altered.act(true))
  const first = await open()
  const stale = await open()
  assert(first && stale)
  const results = await Promise.allSettled([first.act(true), first.act(true)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  await assert.rejects(() => stale.act(true))
  assert.equal(sends.length, 1)
  assert.deepEqual(decisions, ['approved'])
})

test('the bridge and browser reject spending commands and expose only necessary payment evidence', async t => {
  const { node, sends } = wallet(t)
  const params = { payment_hash: hash('a') }
  for (const method of ['send_payment', 'open_channel', 'abandon_channel', 'settle_invoice', 'cancel_invoice', 'shutdown_channel']) {
    assert.throws(() => approvedCall(method, params))
    await assert.rejects(() => observe(node, method, params))
  }
  const evidence = await observe(node, 'get_payment', params)
  assert.deepEqual(evidence, { ...params, status: 'Success', fee: '0x0' })
  assert.equal(sends.length, 0)
})

test('reduced price accepts only the single six-unit share and binds the approved venue revision', async t => {
  const { state, open, act, sends } = wallet(t)
  const request = quote('6.00', 'a', '6.00')
  state.request = request
  request.slot.total = '60.00'
  await assert.rejects(open)
  request.slot.inventory = {
    mode: 'operator', practice: false, resource: 'Pitch 1', timeZone: 'UTC', endsAt: new Date(now + 7_200_000).toISOString(),
  }
  request.slot.reduction = {
    previous: 'a'.repeat(48), revision: 'b'.repeat(48), prior: '72.00', effectiveAt: new Date(now - 60_000).toISOString(),
  }
  assert.throws(() => steps({ ...request, amount: '7.20', limit: '7.20' }, venue, []))
  assert.throws(() => steps({ ...request, amount: '0.80' }, venue, [hash('b')]))
  await act()
  assert.equal(sends.length, 1)
  assert.equal(sends[0].amount, hex(600_000_000n))
  state.request = { ...request, hash: hash('b') }
  await assert.rejects(open)
  assert.equal(sends.length, 1)
})
