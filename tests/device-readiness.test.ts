import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createECDH } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { deviceDecisions } from '../apps/web/server/device/decisions.ts'
import { accept, checkOpening, deviceStatus } from '../apps/web/server/device/provision.ts'
import { scopeFor, validPairingCode } from '../apps/web/server/device/records.ts'
import { watchPairing } from '../apps/web/server/device/renew.ts'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import type { Attempt } from '../apps/web/server/payments/journal.ts'
import { profile } from './wallet-fixture.ts'

const key = createECDH('secp256k1').generateKeys('hex', 'compressed')
const channel = `0x${'45'.repeat(32)}`
const game = 'ba'.repeat(24)
const hash = `0x${'cd'.repeat(32)}`
const privateFile = (path: string, text: string) => writeFileSync(path, text, { mode: 0o600 })

function setup(t: TestContext, gatewayPort = 18640) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'quorate-device-'))
  const file = join(folder, 'device.json')
  const config = {
    origin: 'https://test.invalid:8491',
    phoneOrigin: 'https://test.invalid:8492',
    gatewayPort,
    token: 'ab'.repeat(32),
    code: 'cd'.repeat(16),
    pairUntil: Date.now() + 100_000,
    venue: { url: 'http://127.0.0.1:18641', key: createECDH('secp256k1').generateKeys('hex', 'compressed') },
  }
  const P10 = { key, url: `http://127.0.0.1:${gatewayPort}`, token: config.token }
  const p = {
    ...profile(),
    device: true,
    walletOrigin: config.origin,
    phoneOrigin: config.phoneOrigin,
    nodes: { P10, V: config.venue },
  }
  privateFile(file, JSON.stringify(config))
  privateFile(`${file}.sqlite`, '')
  const db = new DatabaseSync(`${file}.sqlite`)
  t.after(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
  db.exec(`CREATE TABLE binding(id INTEGER PRIMARY KEY,scope TEXT,auth TEXT,pubkey TEXT,funding TEXT);
    CREATE TABLE onboarding(id INTEGER PRIMARY KEY,funded INTEGER,invitation TEXT);
    INSERT INTO onboarding VALUES(1,0,NULL);
    CREATE TABLE decisions(hash TEXT PRIMARY KEY,decision TEXT,game TEXT,amount TEXT,recorded INTEGER)`)
  db.prepare('INSERT INTO binding(id,scope) VALUES(1,?)').run(scopeFor(config))
  const pair = () => db.prepare('UPDATE binding SET auth=?,pubkey=?,funding=?').run('00'.repeat(32), key, '{}')
  const online = { active: true, state: '', reverse: '0x12a05f200' }
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { method, id, jsonrpc } = JSON.parse(String(init.body))
    const player = url === `${P10.url}/`
    assert(player || url === `${config.venue.url}/`)
    calls.push(method)
    if (player && !online.active) return new Response(null, { status: 403 })
    const ok = (result: unknown) => Response.json({ id, jsonrpc, result })
    if (method === 'node_info')
      return ok({
        pubkey: player ? key : config.venue.key,
        chain_hash: testnetChain,
        version: '0.11.0-rc2',
        tlc_min_value: '0x0',
      })
    assert.equal(method, 'list_channels')
    return ok({
      channels: online.state
        ? [
            {
              channel_id: channel,
              channel_outpoint: `0x${'bb'.repeat(36)}`,
              pubkey: player ? config.venue.key : key,
              pending_tlcs: [],
              state: { state_name: online.state },
              is_public: false,
              is_one_way: false,
              funding_udt_type_script: null,
              enabled: true,
              offered_tlc_balance: '0x0',
              received_tlc_balance: '0x0',
              local_balance: player ? '0x4a817c800' : online.reverse,
              remote_balance: player ? online.reverse : '0x4a817c800',
            },
          ]
        : [],
    })
  })
  return { db, file, p, config, pair, online, calls }
}

test('pairing status separates expired links, registration and disconnected wallets without disclosing credentials', async t => {
  const { db, file, config, pair, online, calls } = setup(t)
  const read = () => deviceStatus(file)
  assert.deepEqual(await read(), {
    stage: 'awaiting-pairing',
    ready: false,
    funded: false,
    invitationPublished: false,
  })
  privateFile(file, JSON.stringify({ ...config, pairUntil: Date.now() - 1 }))
  assert.equal((await read()).stage, 'expired')
  db.prepare('UPDATE binding SET auth=?').run('00'.repeat(32))
  assert.equal((await read()).stage, 'registering')
  assert.equal(calls.length, 0)
  pair()
  online.active = false
  assert.equal((await read()).stage, 'wallet-unreachable')
  online.active = true
  assert.equal((await read()).stage, 'awaiting-funding')
  privateFile(file, JSON.stringify({ ...config, token: 'ff'.repeat(32) }))
  await assert.rejects(read, /DEVICE_SCOPE_CHANGED/)
})

test('status CLI requires testnet opt-in and keeps onboarding output private', t => {
  const { file } = setup(t)
  const run = (enabled: string) =>
    spawnSync(process.execPath, ['apps/web/server/device/provision.ts', 'status', file], {
      env: { NODE_ENV: 'test', QUORATE_ENABLE_TESTNET: enabled },
      encoding: 'utf8',
    })
  const disabled = run('0')
  assert.equal(disabled.status, 1)
  assert.equal(disabled.stdout, '')
  const waiting = run('1')
  assert.equal(waiting.status, 2)
  assert.deepEqual(JSON.parse(waiting.stdout), {
    stage: 'awaiting-pairing',
    ready: false,
    funded: false,
    invitationPublished: false,
  })
})

async function loopbackGateway(t: TestContext) {
  const server = createServer()
  t.after(() => {
    if (server.listening) server.close()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  return { server, gatewayPort: address.port }
}

test('renew replaces only an expired unused code while the loopback gateway is stopped', async t => {
  const { file, config, db } = setup(t)
  const { server, gatewayPort } = await loopbackGateway(t)
  const expired = { ...config, pairUntil: Date.now() - 1, gatewayPort, extra: { preserved: true } }
  const original = JSON.stringify(expired)
  privateFile(file, original)
  const run = (flags: string[] = ['--apply'], optIn = '1') =>
    spawnSync(process.execPath, ['apps/web/server/device/provision.ts', 'renew', file, ...flags], {
      env: { NODE_ENV: 'test', QUORATE_ENABLE_TESTNET: optIn },
      encoding: 'utf8',
    })
  const blocked = (flags?: string[], optIn?: string) => {
    const before = readFileSync(file, 'utf8')
    const result = run(flags, optIn)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert(!result.stderr.includes(config.code) && !result.stderr.includes(config.token))
    assert.equal(readFileSync(file, 'utf8'), before)
  }
  blocked()
  await new Promise<void>(resolve => server.close(() => resolve()))
  blocked([])
  blocked(undefined, '0')
  chmodSync(file, 0o644)
  blocked()
  chmodSync(file, 0o600)
  for (const [set, reset] of [
    ["UPDATE binding SET auth='paired'", 'UPDATE binding SET auth=NULL'],
    ["UPDATE binding SET pubkey='registered'", 'UPDATE binding SET pubkey=NULL'],
    ["UPDATE binding SET funding='{}'", 'UPDATE binding SET funding=NULL'],
    ['UPDATE onboarding SET funded=1', 'UPDATE onboarding SET funded=0'],
    ["UPDATE onboarding SET invitation='published'", 'UPDATE onboarding SET invitation=NULL'],
    ["INSERT INTO decisions VALUES('hash','approved','game','7.20',1)", 'DELETE FROM decisions'],
  ]) {
    db.exec(set)
    blocked()
    db.exec(reset)
  }
  for (const suffix of ['.accept', '.channel']) {
    privateFile(file + suffix, hash)
    blocked()
    rmSync(file + suffix)
  }
  const inode = statSync(file).ino
  const start = Date.now()
  const result = run()
  assert.equal(result.status, 0)
  const renewed = JSON.parse(readFileSync(file, 'utf8'))
  assert.notEqual(statSync(file).ino, inode)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.match(renewed.code, /^[0-9a-f]{32}$/)
  assert.notEqual(renewed.code, config.code)
  assert(renewed.pairUntil >= start + 43_200_000 && renewed.pairUntil <= Date.now() + 43_200_000)
  assert.deepEqual(renewed, { ...expired, code: renewed.code, pairUntil: renewed.pairUntil })
  for (const value of [config.code, config.token, renewed.code])
    assert(!(result.stdout + result.stderr).includes(value))
  assert.equal((await deviceStatus(file)).stage, 'awaiting-pairing')
  blocked()
})

function autoRenewal(t: TestContext) {
  const env = process.env
  process.env = { ...env, QUORATE_RENEW_UNUSED_PAIRING: '1', QUORATE_ENABLE_TESTNET: '1' }
  t.after(() => { process.env = env })
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
}

test('a private listener renews an unused grant on startup and expiry, then stops before sponsorship', async t => {
  const { server, gatewayPort } = await loopbackGateway(t)
  const { file, config, db, pair } = setup(t, gatewayPort)
  autoRenewal(t)
  const lifetime = 12 * 60 * 60 * 1000
  const grant = { ...config, gatewayPort, pairUntil: Date.now() - 1 }
  privateFile(file, JSON.stringify(grant))
  delete process.env.QUORATE_RENEW_UNUSED_PAIRING
  watchPairing(file, grant, db, server)
  assert.equal(grant.code, config.code)
  assert(!validPairingCode(grant, config.code))
  process.env.QUORATE_RENEW_UNUSED_PAIRING = '1'
  const stop = watchPairing(file, grant, db, server)
  t.after(stop)
  const first = grant.code
  assert(!validPairingCode(grant, config.code))
  assert(validPairingCode(grant, first))
  assert.equal(grant.pairUntil, Date.now() + lifetime)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), grant)
  t.mock.timers.tick(lifetime - 1)
  assert.equal(grant.code, first)
  t.mock.timers.tick(1)
  assert(!validPairingCode(grant, first))
  assert(validPairingCode(grant, grant.code))
  const paired = readFileSync(file, 'utf8')
  assert.deepEqual(JSON.parse(paired), grant)
  db.exec("UPDATE binding SET auth='claimed'")
  t.mock.timers.tick(lifetime)
  assert.equal(readFileSync(file, 'utf8'), paired)
  assert.equal((await deviceStatus(file)).stage, 'registering')
  pair()
  db.exec('UPDATE onboarding SET funded=1')
  watchPairing(file, grant, db, server)
  t.mock.timers.tick(lifetime * 2)
  assert.equal((await deviceStatus(file)).stage, 'funded')
  assert.equal(readFileSync(file, 'utf8'), paired)
})

test('a renewal cannot overwrite a changed private configuration or run on a different listener', async t => {
  const { file, config, db } = setup(t)
  const { server, gatewayPort } = await loopbackGateway(t)
  autoRenewal(t)
  const grant = { ...config, gatewayPort, pairUntil: Date.now() - 1 }
  const changed = JSON.stringify({ ...grant, code: 'ff'.repeat(16) })
  privateFile(file, changed)
  assert.throws(() => watchPairing(file, { ...grant, gatewayPort: gatewayPort + 1 }, db, server), /DEVICE_GATEWAY_CHANGED/)
  assert.throws(() => watchPairing(file, grant, db, server), /DEVICE_CONFIG_CHANGED/)
  assert.equal(readFileSync(file, 'utf8'), changed)
  assert.equal(grant.code, config.code)
})

test('readiness requires both channel directions and the original acceptance record without sending funds', async t => {
  const { db, file, pair, online, calls } = setup(t)
  const read = () => deviceStatus(file)
  pair()
  db.exec('UPDATE onboarding SET funded=1')
  assert.equal((await read()).stage, 'funded')
  online.state = 'NegotiatingFunding'
  assert.equal((await read()).stage, 'channel-requested')
  privateFile(`${file}.accept`, hash)
  assert.equal((await read()).stage, 'acceptance-unresolved')
  online.state = 'AwaitingChannelReady'
  privateFile(`${file}.channel`, channel)
  assert.equal((await read()).stage, 'confirming')
  online.state = 'ChannelReady'
  db.prepare('UPDATE onboarding SET invitation=?').run(game)
  assert.deepEqual(await read(), { stage: 'ready', ready: true, funded: true, invitationPublished: true })
  const initial = online.reverse
  online.reverse = '0x1'
  await assert.rejects(read, /FIBER_LIQUIDITY/)
  online.reverse = initial
  privateFile(`${file}.channel`, hash)
  await assert.rejects(read, /DEVICE_CHANNEL_CHANGED/)
  assert.deepEqual([...new Set(calls)], ['node_info', 'list_channels'])
})

test('only a stranded opening can be withdrawn and the venue cannot accept it afterwards', async t => {
  const { db, file, config, pair } = setup(t)
  t.mock.restoreAll()
  const env = process.env
  process.env = { ...env, QUORATE_ENABLE_TESTNET: '1' }
  t.after(() => { process.env = env })
  const lock = { code_hash: hash, hash_type: 'type', args: '0x1234' }
  pair()
  db.exec('UPDATE onboarding SET funded=1')
  db.prepare('UPDATE binding SET funding=?').run(JSON.stringify(lock))
  const proposal = {
    channel_id: channel, pubkey: config.venue.key, is_acceptor: false, is_public: false, is_one_way: false,
    funding_udt_type_script: null, channel_outpoint: null, created_at: '0x1',
    state: { state_name: 'NegotiatingFunding', state_flags: 'OUR_INIT_SENT|INIT_SENT' },
    local_balance: '0x4a817c800', remote_balance: '0x0',
  }
  const inbound = { ...proposal, pubkey: key, is_acceptor: true, local_balance: '0x0', remote_balance: proposal.local_balance }
  const state = { pending: false, history: false, spent: false, peer: true, missing: false, accepted: 0, auto: '0x0' }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { method, id, jsonrpc, params } = JSON.parse(String(init.body))
    const ok = (result: unknown) => Response.json({ id, jsonrpc, result })
    if (url === 'https://testnet.ckbapp.dev/') {
      if (method === 'get_block_hash') return ok(testnetChain)
      if (method === 'get_tip_header') return ok({ number: '0x4' })
      assert.equal(method, 'get_cells')
      assert.deepEqual(params[0].script, lock)
      return ok({ objects: state.spent ? [] : [{
        block_number: '0x1', output_data: '0x', output: { type: null, lock, capacity: '0x9502f9000' },
      }] })
    }
    const player = url !== `${config.venue.url}/`
    if (method === 'node_info') return ok({ pubkey: player ? key : config.venue.key, chain_hash: testnetChain,
      version: '0.11.0-rc2', tlc_min_value: '0x0', auto_accept_channel_ckb_funding_amount: state.auto })
    if (method === 'list_peers') return ok({ peers: state.peer ? [{ pubkey: key }] : [] })
    if (method === 'accept_channel') {
      state.accepted++
      return ok({ channel_id: hash })
    }
    assert.equal(method, 'list_channels')
    if (player) return ok({ channels: state.missing ? [] : [proposal] })
    const found = params[0].only_pending ? state.pending : params[0].include_closed && state.history
    return ok({ channels: found ? [inbound] : [] })
  })
  const withdraw = () => checkOpening(file, channel, true)
  assert.equal(await checkOpening(file, channel, false), true)
  assert.equal(await checkOpening(file, hash, true), false)
  for (const change of [{ peer: false }, { pending: true }, { history: true }, { spent: true }, { auto: '0x1' }]) {
    const before = { ...state }
    Object.assign(state, change)
    assert.equal(await withdraw(), false)
    Object.assign(state, before)
  }
  for (const change of [{ created_at: `0x${Date.now().toString(16)}` }, { channel_outpoint: hash },
    { state: { state_name: 'NegotiatingFunding', state_flags: 'THEIR_INIT_SENT' } }, { local_balance: '0x1' }]) {
    const before = { ...proposal }
    Object.assign(proposal, change)
    assert.equal(await withdraw(), false)
    Object.assign(proposal, before)
  }
  for (const suffix of ['.accept', '.channel']) {
    privateFile(file + suffix, channel)
    assert.equal(await withdraw(), false)
    rmSync(file + suffix)
  }
  assert.equal(await withdraw(), true)
  state.missing = true
  assert.equal(await withdraw(), true)
  state.missing = false
  state.pending = true
  await assert.rejects(accept(file), /DEVICE_WITHDRAWN/)
  assert.equal(state.accepted, 0)
  proposal.channel_id = inbound.channel_id = hash
  assert.equal(await accept(file), true)
  assert.equal(state.accepted, 1)
  assert.equal(await checkOpening(file, hash, true), false)
})

test('the paired browser audit binds the authorised game, amount, deadline, identity and channel to verified money', t => {
  const { db, file, p, pair } = setup(t)
  pair()
  privateFile(`${file}.channel`, channel)
  const until = Date.now()
  const attempt: Attempt = {
    leg: 'test',
    hash,
    approval: { status: 'approved', until },
    signed: '',
    secret: '',
    stage: 'done',
    sent: true,
    next: 0,
    verified: until + 10,
  }
  const transfer = { from: 'P10', to: 'V', hash, amount: 720000000n }
  const paid = { sender: 'Success', receiver: 'Paid', status: 'paid' as const, fee: 0n }
  const proof = deviceDecisions(file, p)
  t.after(() => proof.close())
  const inspect = () => proof.verify(game, attempt, transfer, paid)
  assert.throws(inspect, /DEVICE_DECISION_MISMATCH/)
  const save = db.prepare('INSERT OR REPLACE INTO decisions VALUES(?,?,?,?,?)')
  const declined = {
    ...attempt,
    hash: `0x${'ef'.repeat(32)}`,
    approval: { status: 'refused' as const, until },
    sent: false,
  }
  const refused = { ...transfer, hash: declined.hash }
  save.run(declined.hash, 'refused', game, '7.20', until - 10)
  assert.throws(() => proof.verify(game, declined, refused, paid), /DEVICE_DECLINE_CONFLICT/)
  proof.verify(game, declined, refused, {
    sender: 'Missing',
    receiver: 'Cancelled',
    status: 'unknown',
    inactive: true,
    fee: 0n,
  })
  for (const [decision, id, amount, recorded] of [
    ['refused', game, '7.20', until - 1],
    ['approved', game, '8.00', until - 1],
    ['approved', '55'.repeat(24), '7.20', until - 1],
    ['approved', game, '7.20', until],
  ] as const) {
    save.run(hash, decision, id, amount, recorded)
    assert.throws(inspect, /DEVICE_DECISION_MISMATCH/)
  }
  save.run(hash, 'approved', game, '7.20', until - 1)
  assert.throws(() => proof.summary(channel), /DEVICE_PAYMENT_REQUIRED/)
  inspect()
  const refund = { ...transfer, from: 'V', to: 'P10', hash: `0x${'ee'.repeat(32)}` }
  assert.throws(() => proof.verify(game, attempt, refund, paid), /DEVICE_REQUEST_CHANGED/)
  proof.verify(game, { ...attempt, hash: refund.hash, approval: undefined }, refund, paid)
  assert.throws(() => proof.summary(hash), /DEVICE_CHANNEL_CHANGED/)
  assert.deepEqual(proof.summary(channel), { approvals: 1, refusals: 1, paid: '7.20', receivedBack: '7.20' })
  assert.throws(
    () => deviceDecisions(file, { ...p, phoneOrigin: 'https://elsewhere.invalid' }),
    /DEVICE_PROFILE_CHANGED/
  )
})
