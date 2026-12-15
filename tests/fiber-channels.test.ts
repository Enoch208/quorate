import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { channelCommand, localPeer } from '../apps/web/server/fiber/channels.ts'
import { testnetChain } from '../apps/web/server/fiber/index.ts'

const temporary = `0x${'ab'.repeat(32)}`
const final = `0x${'cd'.repeat(32)}`
const open = ['open', 'P01', '150', '130', '8228', '--submit']
const units = (n: number) => `0x${(BigInt(n) * 100_000_000n).toString(16)}`

function rig(t: TestContext, count = 11) {
  const dir = mkdtempSync(join(tmpdir(), 'quorate-commands-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'profile.json')
  const nodes = Object.fromEntries([1, 2, 3, 4, 6, 8, 12, 13, 14, 16, 20].slice(0, count).map((x, i) =>
    [i === 0 ? 'V' : `P${String(i).padStart(2, '0')}`, {
      key: `02${x.toString(16).padStart(64, '0')}`, url: `http://127.0.0.1:${10000 + i}/`,
    }]))
  writeFileSync(file, JSON.stringify({ chain: testnetChain, nodes }), { mode: 0o600 })
  const state = {
    pending: false, connected: false, ready: false, mismatch: false, duplicate: false, lost: '',
    override: '', net: 50, auto: 100, chain: testnetChain, outpointMismatch: false, public: false,
  }
  const actions: { sender: string; method: string; params: unknown[] }[] = []
  t.mock.method(globalThis, 'fetch', async (target: string, options: RequestInit) => {
    const { jsonrpc, id, method, params } = JSON.parse(String(options.body))
    const sender = target === nodes.V.url ? 'V' : 'P01'
    const venue = sender === 'V'
    const pubkey = nodes[venue ? 'P01' : 'V'].key
    const ok = (result: unknown) => {
      if (state.lost === method) throw new Error('lost')
      return Response.json({ jsonrpc, id, result })
    }
    if (method === 'node_info') return ok({
      version: '0.11.0-rc2', chain_hash: state.chain, pubkey: state.override || nodes[sender].key,
      auto_accept_channel_ckb_funding_amount: units(state.auto), open_channel_auto_accept_min_ckb_funding_amount: units(100),
    })
    if (method === 'list_peers') return ok({
      peers: state.connected ? [{ pubkey, address: localPeer(pubkey, 8228) }] : [],
    })
    if (method === 'list_channels') {
      const pending = params[0].only_pending
      if (!(pending ? state.pending : state.ready)) return ok({ channels: [] })
      const channel = {
        pubkey, is_acceptor: venue, is_public: state.public, is_one_way: false, funding_udt_type_script: null,
        channel_id: pending && !(venue && state.mismatch) ? temporary : final,
        enabled: !pending, state: { state_name: pending ? 'NegotiatingFunding' : 'ChannelReady' },
        local_balance: units(venue ? 0 : 150), remote_balance: units(venue ? state.net : 0),
        channel_outpoint: pending ? null : `0x${(venue && state.outpointMismatch ? 'cd' : 'ab').repeat(36)}`,
      }
      return ok({ channels: state.duplicate ? [channel, channel] : [channel] })
    }
    actions.push({ sender, method, params })
    if (method === 'connect_peer') {
      state.connected = true
      return ok(null)
    }
    if (method === 'open_channel') {
      state.pending = true
      return ok({ temporary_channel_id: temporary })
    }
    if (method === 'accept_channel') {
      state.pending = false
      state.ready = true
      return ok({ channel_id: final })
    }
    throw new Error('unexpected method')
  })
  return { run: (args = open) => channelCommand(args, file), state, actions, nodes }
}

test('loopback peer ID matches the published FNN public key vector', () => {
  const address = localPeer('0291a6576bd5a94bd74b27080a48340875338fff9f6d6361fe6b8db8d0d1912fcc', 8228)
  assert.equal(address, '/ip4/127.0.0.1/tcp/8228/p2p/QmbKyzq9qUmymW2Gi8Zq7kKVpPiNA1XUJ6uMvsUC4F3p89')
})

test('status and preview are read-only, then both roles fund the exact private channel once', async t => {
  const { run, actions, nodes } = rig(t)
  assert.equal((await run(['status', 'P01'])).phase, 'empty')
  assert.equal((await run(open.slice(0, -1))).phase, 'empty')
  assert.equal(actions.length, 0)
  assert.equal((await run()).phase, 'accepted')
  assert.equal((await run()).phase, 'ready')
  assert.deepEqual(actions, [
    { sender: 'P01', method: 'connect_peer', params: [{ address: localPeer(nodes.V.key, 8228), save: true }] },
    { sender: 'P01', method: 'open_channel', params: [{ pubkey: nodes.V.key, public: false, one_way: false, funding_amount: units(150) }] },
    { sender: 'V', method: 'accept_channel', params: [{ temporary_channel_id: temporary, funding_amount: units(130) }] },
  ])
})

test('a two-node probe profile can only open its configured pair', async t => {
  const { run, actions } = rig(t, 2)
  await assert.rejects(run(['open', 'P02', '150', '130', '8228', '--submit']), /FIBER_PROFILE/)
  assert.equal(actions.length, 0)
  assert.equal((await run()).phase, 'accepted')
  assert.equal((await run(['status', 'P01'])).phase, 'ready')
})

test('unbound identities, unsafe plans and existing attempts fail before submitting', async t => {
  const { run, state, actions } = rig(t)
  await assert.rejects(run(['open', 'P01', '901', '100', '8228', '--submit']), /FIBER_FUNDING_CAP/)
  await assert.rejects(run(['open', 'P01', '200', '105', '8228', '--submit']), /FIBER_AUTO_ACCEPT_CONFLICT/)
  await assert.rejects(run(['open', 'P01', '150', '99.99', '8228', '--submit']), /FIBER_RESERVE/)
  state.override = 'unknown'
  await assert.rejects(run(), /FIBER_IDENTITY/)
  state.override = ''
  state.chain = 'other'
  await assert.rejects(run(), /FIBER_NETWORK/)
  state.chain = testnetChain
  state.pending = true
  await assert.rejects(run(), /FIBER_ALREADY_PENDING/)
  state.duplicate = true
  await assert.rejects(run(), /FIBER_UNEXPECTED_CHANNEL/)
  state.duplicate = false
  state.public = true
  await assert.rejects(run(), /FIBER_CHANNEL_MISMATCH/)
  assert.equal(actions.length, 0)
})

for (const lost of ['open_channel', 'accept_channel']) {
  test(`an ambiguous ${lost} reply never repeats a funded command`, async t => {
    const { run, state, actions } = rig(t)
    state.lost = lost
    await assert.rejects(run(), /FIBER_UNREACHABLE/)
    if (lost === 'open_channel') await assert.rejects(run(), /FIBER_RECONCILE_OPEN/)
    else assert.equal((await run()).phase, 'ready')
    assert.equal(actions.filter(a => a.method === lost).length, 1)
  })
}

test('venue acceptance requires matching temporary IDs and exact post-reserve amount', async t => {
  const { run, state, actions } = rig(t)
  state.net = 51
  await assert.rejects(run(), /FIBER_RECONCILE_OPEN/)
  state.net = 50
  state.mismatch = true
  await assert.rejects(run(), /FIBER_RECONCILE_OPEN/)
  state.mismatch = false
  assert.equal((await run()).phase, 'accepted')
  state.outpointMismatch = true
  await assert.rejects(run(), /FIBER_CHANNEL_MISMATCH/)
  assert.equal(actions.filter(a => a.method === 'open_channel').length, 1)
  assert.equal(actions.filter(a => a.method === 'accept_channel').length, 1)
})

test('matching automatic acceptance never triggers manual venue funding', async t => {
  const { run, actions } = rig(t)
  const args = ['open', 'P01', '200', '100', '8228', '--submit']
  assert.equal((await run(args)).phase, 'pending')
  assert.equal((await run(args)).phase, 'pending')
  assert.equal(actions.filter(a => a.method === 'open_channel').length, 1)
  assert.equal(actions.filter(a => a.method === 'accept_channel').length, 0)
})
