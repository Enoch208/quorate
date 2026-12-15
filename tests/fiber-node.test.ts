import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFiber, inspectNode, testnetChain } from '../apps/web/server/fiber/index.ts'

const pubkey = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const url = 'http://127.0.0.1:8227'
const venue = { key: pubkey, url }
const player = { key: `03${pubkey.slice(2)}`, url: 'http://127.0.0.1:8228' }

test('inspectNode uses the pinned local release and encodes a known testnet lock script', async t => {
  const peer = '/ip4/127.0.0.1/tcp/8228/p2p/QmLocal'
  const info = {
    pubkey, chain_hash: testnetChain, version: '0.11.0-rc2', addresses: [peer],
    default_funding_lock_script: {
      code_hash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
      hash_type: 'type', args: '0x24ab9e804a1b7f3f303ff54af57e6a0112c72f2a',
    },
  }
  t.mock.method(globalThis, 'fetch', async (target: string, init: RequestInit) => {
    assert.equal(target, `${url}/`)
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer local-test')
    const { jsonrpc, id, method, params } = JSON.parse(String(init.body))
    assert.equal(method, 'node_info')
    assert.deepEqual(params, [])
    return Response.json({ jsonrpc, id, result: info })
  })
  assert.deepEqual(await inspectNode(url, 'local-test'), {
    key: pubkey, peer,
    address: 'ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqfy4w0gqjsm0ulnq0l4ft6hu6spztrj72sjtcnx4',
  })
  info.version = '0.11.0'
  await assert.rejects(inspectNode(url, 'local-test'), /FIBER_VERSION/)
  info.version = '0.11.0-rc2'
  info.chain_hash = '0x92b197aa1fba0f63633922c61c92375c9c074a93e85963554f5499fe1450d0e5'
  await assert.rejects(inspectNode(url, 'local-test'), /FIBER_NETWORK/)
})

test('rejects mainnet, shared identities, untrusted locations and credentials in URLs before any calls', async t => {
  const fetcher = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request') })
  assert.throws(() => createFiber({ V: venue, P01: player }, 'mainnet'), /FIBER_NETWORK/)
  assert.throws(() => createFiber({ V: venue, P01: { ...player, key: pubkey } }, testnetChain), /FIBER_NODE_BINDING/)
  for (const target of ['https://public.invalid', 'http://10.1.0.22', 'http://me:pass@localhost', 'http://localhost/?key=abc']) {
    assert.throws(() => createFiber({ V: venue, P01: { ...player, url: target } }, testnetChain), /FIBER_ENDPOINT/)
  }
  await assert.rejects(inspectNode('https://192.168.0.12', 'local-test'), /FIBER_LOCAL_ONLY/)
  assert.equal(fetcher.mock.callCount(), 0)
})

test('credentials, RPC details and unmatched response IDs never become application errors', async t => {
  t.mock.method(globalThis, 'fetch', async (_target: string, init: RequestInit) => {
    const { id } = JSON.parse(String(init.body))
    return Response.json({ jsonrpc: '2.0', id: `${id}x`, error: { code: -1, message: 'secret detail' } })
  })
  await assert.rejects(inspectNode(url, 'local-test'), { message: 'FIBER_RESPONSE_ID' })
})
