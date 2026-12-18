import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { createFiber, testnetChain } from '../apps/web/server/fiber/index.ts'
import { verifySecret } from '../apps/web/server/fiber/invoice.ts'
import type { NodeConfig } from '../apps/web/server/fiber/rpc.ts'
import { digest, identify, identities, login, players, type Profile, readProfile } from '../apps/web/server/payments/config.ts'
import { check, encode } from '../apps/web/server/payments/journal.ts'
import { certified, probe, probeKey } from '../apps/web/server/payments/probe.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { unpack, walletLink } from '../apps/web/server/signer/request.ts'
import { db, reconnect } from './temporary-db.ts'

const hex = (value: bigint) => `0x${value.toString(16)}`

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'quorate-ten-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'profile.json')
  const node = (port: number) => ({
    url: `http://127.0.0.1:${port}`, token: digest(`gateway-${port}`),
    key: createECDH('secp256k1').generateKeys('hex', 'compressed'),
  })
  const nodes = Object.fromEntries(identities.map((actor, i) => [actor, node(11000 + i)]))
  const verificationPeer = node(12000)
  const settings = {
    operatorDesk: true, device: true, independent: true, nodes, verificationPeer,
    phoneOrigin: 'https://desk.invalid:8443', walletOrigin: 'https://wallet.invalid',
    chain: testnetChain, key: digest('private'), database: 'postgres:///postgres',
    codes: Object.fromEntries(identities.map(actor => [actor, digest(`code-${actor}`)])),
  }
  function read(patch: object = {}) {
    writeFileSync(file, JSON.stringify({ ...settings, ...patch }), { mode: 0o600 })
    return readProfile(file)
  }
  return { read, settings }
}

test('all ten gateways are mandatory, unique and isolated from reusable desk and legacy credentials', t => {
  const { read, settings } = setup(t)
  const { nodes, verificationPeer } = settings
  const p = read()
  const legacy = read({ independent: undefined, verificationPeer: undefined })
  assert.notEqual(p.pool, legacy.pool)
  for (const actor of identities) {
    const code = `code-${actor}`
    const session = login(p, code)
    if (actor === 'P01' || actor === 'V') {
      assert(session)
      assert.equal(identify(p, session), actor)
      assert.equal(identify(legacy, session), null)
    } else assert.equal(session, null)
  }
  const patch = (fields: Partial<NodeConfig>) => ({ nodes: { ...nodes, P03: { ...nodes.P03, ...fields } } })
  for (const invalid of [
    { independent: false }, { device: false }, { operatorDesk: false }, { verificationPeer: undefined },
    { verificationPeer: nodes.P05 }, { verificationPeer: { ...verificationPeer, key: nodes.V.key } },
    { walletOrigin: settings.phoneOrigin }, { standing: {} }, { nodes: { ...nodes, P03: undefined } },
    patch({ token: undefined }), patch({ token: nodes.P02.token }), patch({ url: nodes.P10.url }),
    patch({ url: 'https://public.invalid' }), patch({ key: verificationPeer.key }), patch({ key: nodes.P08.key }),
    patch({ url: verificationPeer.url }), patch({ token: verificationPeer.token }),
  ]) assert.throws(() => read(invalid))
  assert.notEqual(read(patch({ url: 'http://127.0.0.1:14000' })).pool, p.pool)
})

// Exercise the real Fiber adapter against local JSON-RPC doubles. Only a phone
// can move a hold to Inflight. Server send_payment is limited to venue returns.
function network(t: TestContext, p: Profile) {
  assert(p.verificationPeer)
  const nodes: Record<string, NodeConfig> = { ...p.nodes, probe: p.verificationPeer }
  const actors = Object.keys(nodes)
  const port = createFiber(p.nodes, testnetChain, true)
  const claims = new Set<string>()
  const approvals = new Map<string, string>()
  const refused = new Set<string>()
  const offline = new Set<string>()
  const attempts: string[] = []
  const sent: string[] = []
  function newInvoice(to: string, hash: string, amount: string) {
    const attrs = [
      { expiry_time: '0x258' }, { feature: [] }, { final_htlc_minimum_expiry_delta: hex(9_600_000n) },
      { hash_algorithm: 'sha256' }, { payee_public_key: nodes[to].key },
    ]
    return {
      amount, to, from: to === 'V' ? '' : 'V', status: 'Open', hash,
      invoice_address: `fibt${BigInt(amount)}1${hash}`,
      invoice: {
        currency: 'Fibt', amount, signature: '0a'.repeat(104),
        data: { attrs, payment_hash: hash, timestamp: hex(BigInt(Date.now())) },
      },
    }
  }
  const payments = new Map<string, ReturnType<typeof newInvoice>>()
  const channel = (player: string, venue: boolean) => {
    const active = [...payments.values()].filter(a => a.from === player && a.status === 'Received')
    const amount = hex(active.reduce((sum, a) => sum + BigInt(a.amount), 0n))
    return {
      pubkey: nodes[venue ? player : 'V'].key, channel_id: `0x${digest(player)}`,
      channel_outpoint: `0x${digest(player)}00000000`,
      state: { state_name: 'ChannelReady' }, is_public: false, is_one_way: false, enabled: true,
      funding_udt_type_script: null, local_balance: hex(5_000_000_000n), remote_balance: hex(5_000_000_000n),
      offered_tlc_balance: venue ? '0x0' : amount, received_tlc_balance: venue ? amount : '0x0',
      pending_tlcs: active.map((a, i) => ({
        payment_hash: a.hash, amount: a.amount, expiry: hex(BigInt(Date.now()) + 9_600_000n),
        forwarding_channel_id: null, forwarding_tlc_id: null, id: hex(BigInt(i)),
        status: venue ? { Inbound: 'Committed' } : { Outbound: 'Committed' },
      })),
    }
  }
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const url = new URL(input)
    const actor = actors.find(id => nodes[id].url === url.origin)
    assert(actor)
    assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${nodes[actor].token}`)
    if (url.pathname.startsWith('/decision/')) {
      const hash = url.pathname.slice('/decision/'.length)
      assert.equal(approvals.get(hash) ?? actor, actor)
      return Response.json({ status: refused.has(hash) ? 'refused' : approvals.has(hash) ? 'approved' : 'pending' })
    }
    if (offline.has(actor)) throw new Error('Phone not connected')
    const { id, jsonrpc, params, method } = JSON.parse(String(init.body))
    const ok = (result: unknown) => Response.json({ id, jsonrpc, result })
    const missing = (message: string) => Response.json({ id, jsonrpc, error: { code: -32000, message } })
    if (method === 'node_info') return ok({
      version: '0.11.0-rc2', chain_hash: testnetChain, pubkey: nodes[actor].key, tlc_min_value: '0x0',
    })
    if (method === 'list_channels') return ok({
      channels: actor === 'V' ? [...players, 'probe'].map(player => channel(player, true)) : [channel(actor, false)],
    })
    assert.notEqual(actor, 'probe')
    const arg = params[0]
    const hash: string = arg.payment_hash
    const entry = payments.get(hash)
    if (method === 'get_invoice') {
      if (!entry) return missing('invoice not found')
      assert.equal(entry.to, actor)
      return ok(entry)
    }
    if (method === 'parse_invoice') return ok([...payments.values()].find(a => a.invoice_address === arg.invoice))
    if (method === 'new_invoice') {
      assert(!entry)
      if (actor !== 'V') {
        verifySecret(arg.payment_preimage, { from: 'V', to: actor, amount: BigInt(arg.amount), hash })
        claims.add(hash)
      } else assert.equal(arg.payment_preimage, undefined)
      const created = newInvoice(actor, hash, arg.amount)
      payments.set(hash, created)
      return ok(created)
    }
    assert(entry)
    if (method === 'send_payment') {
      attempts.push(actor)
      assert.equal(actor, 'V')
      assert(claims.has(hash) && !sent.includes(hash))
      assert.equal(arg.invoice, entry.invoice_address)
      assert.equal(arg.target_pubkey, nodes[entry.to].key)
      assert.equal(arg.max_fee_amount, '0x0')
      sent.push(hash)
      entry.status = 'Paid'
      if (entry.to === 'P03') throw new Error('Receipt lost after payment')
      return ok({ payment_hash: hash, fee: '0x0', status: 'Success' })
    }
    if (method === 'get_payment') {
      if (!entry.from || entry.status === 'Open')
        return missing(`InvalidParameter: Payment session not found: PaymentSessionKey { payment_hash: Hash256(${hash}), upstream_tlc_key: None }`)
      assert.equal(actor, entry.from)
      const status = entry.status === 'Paid' ? 'Success' : entry.status === 'Received' ? 'Inflight' : 'Failed'
      return ok({ payment_hash: hash, fee: '0x0', status })
    }
    assert.equal(actor, 'V')
    if (method === 'settle_invoice') {
      verifySecret(arg.payment_preimage, { from: entry.from, to: 'V', amount: BigInt(entry.amount), hash })
      assert.equal(entry.status, 'Received')
      entry.status = 'Paid'
      return ok({})
    }
    assert.equal(method, 'cancel_invoice')
    entry.status = 'Cancelled'
    return ok(entry)
  })

  function decide(actor: string, url: string, game: string, approve = true) {
    const token = nodes[actor].token
    assert(token)
    const link = new URL(url)
    assert.equal(link.origin, p.walletOrigin)
    const read = (tag: string, seat: string, secret = token) => unpack(link.origin, secret, tag, nodes.V.key, seat)
    const tag = link.hash.slice(1)
    const { request, transfer } = read(tag, actor)
    assert.equal(request.game, game)
    const other = actor === 'P10' ? 'P01' : 'P10'
    assert.throws(() => read(tag, other), /SIGNER_BINDING/)
    assert.throws(() => read(tag, actor, nodes[other].token), /SIGNER_LINK/)
    const wrong = walletLink(link.origin, token, { ...request, actor: 'V' }).split('#')[1]
    assert.throws(() => read(wrong, 'V'), /SIGNER_BINDING/)
    const entry = payments.get(transfer.hash)
    assert(entry && entry.invoice_address === request.invoice && entry.status === 'Open' && !entry.from)
    assert.equal(transfer.from, actor)
    assert.equal(transfer.to, 'V')
    assert.equal(transfer.amount, BigInt(entry.amount))
    if (!approve) return refused.add(transfer.hash)
    approvals.set(entry.hash, actor)
    entry.from = actor
    entry.status = 'Received'
  }
  return { port, decide, payments, approvals, sent, attempts, offline }
}

test('ten distinct signing gateways authorise their own slices and recover every refund without resending', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const p = setup(t).read()
  const { port, decide, payments, approvals, sent, attempts, offline } = network(t, p)
  await assert.rejects(probe(db, p, port), /separate venue verification/)
  assert.equal(await certified(db, p, port), false)
  assert(p.verificationPeer)
  const original = { ...p, nodes: { ...p.nodes, P01: p.verificationPeer } }
  const snapshot = await createFiber({ V: p.nodes.V, P01: p.verificationPeer }, testnetChain).snapshot('P01', 'V')
  await db`INSERT INTO q_probes VALUES(${probeKey(original)},${encode({ snapshots: [snapshot] })},true)`
  assert.equal(await certified(db, p, port), true)
  offline.add('probe')
  await assert.rejects(certified(db, p, port))
  offline.clear()
  for (const actor of players) {
    await port.ready(actor, 'V', 900_000_000n)
    await port.ready('V', actor, 900_000_000n)
    await assert.rejects(port.send({ from: actor, to: 'V', amount: 720_000_000n, hash: `0x${digest(actor)}` }, 'no'), /SIGNER_REQUIRED/)
  }
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { offer } = await service(db, p, 'V', null, {
    action: 'offer', venue: 'Local trial', resource: 'Test pitch', timeZone: 'Africa/Lagos',
    deadline: new Date(Date.now() + 3_600_000).toISOString(), startsAt: new Date(Date.now() + 7_200_000).toISOString(),
    endsAt: new Date(Date.now() + 10_800_000).toISOString(),
  })
  assert(offer)
  const { game } = await service(db, p, 'P01', null, { action: 'publish', offer })
  assert(game)
  const { id } = game
  const view = async (actor: string, input?: Command) => {
    const result = await service(db, p, actor, id, input)
    assert(result.game)
    if (actor !== 'V') assert.equal(result.wallet, 'interactive')
    else assert.equal(result.game.walletRequest, undefined)
    return result.game
  }
  const drain = async () => {
    for (let i = 0; i < 120; i++) if (!await tick(db, p, port, id)) return
    assert.fail('Worker did not reach a resting state')
  }
  const hold = 'Mock-hold'
  await view('V', { action: 'grant', id, version: game.version, calendarReference: hold, attested: true })
  const join = async (actor: string, limit: string) =>
    view(actor, { action: 'join', id, version: (await view(actor)).version, limit })
  await join('P07', '7.20')
  await drain()
  const first = (await view('P07')).walletRequest
  assert(first)
  decide('P07', first.url, id, false)
  t.mock.timers.tick(1001)
  await drain()
  assert((await view('P07')).canJoin)
  for (const actor of players) await join(actor, actor === 'P01' ? '9.00' : '7.20')
  await drain()
  const [state] = await load(db, p, id)
  for (const leg of state.engine.legs) {
    const a = state.attempts.find(a => a.leg === leg.id)
    assert(a)
    assert.throws(() => check(p, state, leg, { ...a, approval: undefined }))
  }
  assert.equal((await view('V')).count, 0)
  assert.equal(attempts.length, 0)
  for (const actor of players) {
    const pending = await view(actor)
    assert(pending.walletRequest)
    decide(actor, pending.walletRequest.url, id)
  }
  t.mock.timers.tick(1001)
  await drain()
  for (const amount of ['0.80', '1.00']) {
    const next = (await view('P01')).walletRequest
    assert(next)
    assert.equal(next.amount, amount)
    decide('P01', next.url, id)
    t.mock.timers.tick(1001)
    await drain()
  }
  assert.equal(approvals.size, 12)
  assert.equal(new Set(approvals.values()).size, 10)
  assert.equal(attempts.length, 0)
  const ready = await view('P01')
  assert.equal(ready.count, 10)
  await view('P01', { action: 'close', id, version: ready.version })
  await drain()
  const funded = await view('V')
  assert.equal(funded.totals.paid, '72.00')
  assert.equal((await view('P01')).released, '1.80')
  const review = await view('V', { action: 'confirm', id, version: funded.version })
  const request = review.inventory?.review?.request
  assert(request)
  const booked = await view('V', { action: 'confirm', id, version: review.version,
    calendar: { request, hold, booking: 'Mock-booking', attested: true } })
  assert.equal(booked.state, 'booked')
  await view('V', { action: 'cancel', id, version: booked.version })
  for (const actor of players) {
    const receipt = await view(actor)
    assert.equal(receipt.owed, '7.20')
    await view(actor, { action: 'claim', id, version: receipt.version })
  }
  offline.add('P08')
  await drain()
  assert.equal((await view('P03')).received, '0.00')
  assert.equal((await view('P08')).owed, '7.20')
  assert.equal(sent.length, 9)
  await reconnect()
  offline.clear()
  t.mock.timers.tick(5001)
  await drain()
  assert.equal(sent.length, 10)
  assert.equal(payments.size, 23)
  assert.deepEqual(attempts, Array(10).fill('V'))
  for (const actor of players) assert.equal((await view(actor)).received, '7.20')
  const postings = await db`SELECT account,sum(amount) AS net FROM q_postings WHERE game=${id} GROUP BY account`
  assert.equal(postings.length, 11)
  assert(postings.every(row => row.net === '0'))
})
