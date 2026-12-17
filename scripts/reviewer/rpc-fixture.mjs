import assert from 'node:assert/strict'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { identities } from '../../apps/web/server/payments/config.ts'
import { secret } from '../pilot/files.mjs'
import { lock, pubkey } from './fixture.mjs'

export function offlineRPC(t, { base, source }) {
  const venue = source.nodes.V.key
  const device = { pubkey: pubkey(), script: lock() }
  const keys = identities.map(id => source.nodes[id].key)
  keys[10] = device.pubkey
  const locks = keys.map(() => lock())
  const state = { funded: false, opening: false, accepted: 0, device }
  const channel = keys.map(() => ({ channelId: `0x${secret(32)}`, outpoint: `0x${secret(36)}` }))
  const side = (n, player) => {
    const pending = n === 10 && !state.accepted
    const reverse = pending ? '0x0' : '0x12a05f200'
    return {
      channel_id: channel[n].channelId, channel_outpoint: channel[n].outpoint, pubkey: player ? venue : keys[n],
      is_acceptor: !player, is_public: false, is_one_way: false, funding_udt_type_script: null, enabled: true,
      state: { state_name: pending ? 'NegotiatingFunding' : 'ChannelReady' },
      local_balance: player ? '0x4a817c800' : reverse, remote_balance: player ? reverse : '0x4a817c800',
      pending_tlcs: [], offered_tlc_balance: '0x0', received_tlc_balance: '0x0',
    }
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method, jsonrpc, id, params } = JSON.parse(init.body)
    const ok = result => Response.json({ id, jsonrpc, result })
    if (url === 'https://testnet.ckbapp.dev/') {
      if (method === 'get_block_hash') return ok(testnetChain)
      if (method === 'get_tip_header') return ok({ number: '0xa' })
      assert.equal(method, 'get_cells')
      assert.deepEqual(params[0].script, device.script)
      return ok({ objects: state.funded ? [{
        output_data: '0x', block_number: '0x8', output: { lock: device.script, type: null, capacity: '0x9502f9000' },
      }] : [] })
    }
    const offset = Number(new URL(url).port) - base
    const n = offset === 25 ? 10 : offset / 2
    assert.equal(url, `http://127.0.0.1:${base + offset}/`)
    assert(Number.isInteger(n) && keys[n])
    if (method === 'node_info') return ok({
      pubkey: offset === 20 ? source.nodes.P10.key : keys[n], tlc_min_value: '0x0',
      ...(offset !== 25 && { default_funding_lock_script: locks[n] }),
      version: '0.11.0-rc2', chain_hash: testnetChain, auto_accept_channel_ckb_funding_amount: '0x0',
    })
    if (method === 'list_peers') return ok({ peers: [{ pubkey: device.pubkey }] })
    if (method === 'accept_channel') {
      assert.equal(n, 0)
      assert.equal(params[0].temporary_channel_id, channel[10].channelId)
      assert.equal(BigInt(params[0].funding_amount), 15000000000n)
      state.accepted++
      return ok({ channel_id: channel[10].channelId })
    }
    assert.equal(method, 'list_channels')
    if (n !== 0) return ok({ channels: n !== 10 || state.opening ? [side(n, true)] : [] })
    if (params[0].only_pending) return ok({ channels: state.opening && !state.accepted ? [side(10, false)] : [] })
    return ok({ channels: keys.slice(1, state.accepted ? 11 : 10).map((_, i) => side(i + 1, false)) })
  })
  return { state, probe: channel[1] }
}
