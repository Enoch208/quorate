import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { test, type TestContext } from 'node:test'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { chainProxy } from '../apps/web/server/hosted/chain.ts'

const hash = `0x${'a'.repeat(64)}`
const outpoint = { tx_hash: hash, index: '0x0' }
const lock = { code_hash: hash, args: '0x12', hash_type: 'type' }
const output = { capacity: '0x5a', lock, type: null }
const cell = { status: 'live', cell: { output, data: { content: '0x' } } }
const rpc = (method: string, params: unknown[]) => ({ jsonrpc: '2.0', id: 1, method, params })
const genesis = rpc('get_block_hash', ['0x0'])
const tip = rpc('get_tip_header', [])
const live = rpc('get_live_cell', [outpoint, true])
const median = rpc('get_block_median_time', [hash])
const at = (offset = 0) => `0x${(Date.now() + offset).toString(16)}`
const response = (result: unknown) => Response.json({ jsonrpc: '2.0', id: 1, result })

async function setup(t: TestContext, transport: typeof fetch, timeout?: number) {
  const reader = chainProxy(transport, timeout)
  reader.listen(0, '127.0.0.1')
  await once(reader, 'listening')
  const address = reader.address()
  assert(address && typeof address === 'object')
  t.after(() => new Promise<void>(resolve => reader.close(() => resolve())))
  return (body: unknown, headers: Record<string, string> = {}, path = '/', method = 'POST') =>
    new Promise<{ status: number; text: string; cors?: string }>((resolve, reject) => {
      const encoded = typeof body === 'string' ? body : JSON.stringify(body)
      const req = request({
        host: '127.0.0.1', port: address.port, path, method, agent: false,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded), ...headers },
      }, res => {
        let text = ''
        res.setEncoding('utf8').on('data', chunk => { text += chunk })
        res.on('end', () => resolve({
          status: res.statusCode ?? 0, text, cors: res.headers['access-control-allow-origin'],
        }))
      })
      req.on('error', reject)
      req.end(encoded)
    })
}

test('guest chain proxy sends only four Rust read shapes, pins the endpoint and rechecks genesis and tip', async t => {
  const calls: unknown[] = []
  const timestamp = at()
  const results = new Map<string, unknown>([
    [genesis.method, testnetChain], [tip.method, { hash, timestamp }],
    [live.method, cell], [median.method, timestamp],
  ])
  const post = await setup(t, async (url, init) => {
    assert.equal(url, 'https://testnet.ckbapp.dev/')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.cache, 'no-store')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.credentials, 'omit')
    assert(init?.signal)
    assert.equal(new Headers(init.headers).has('authorization'), false)
    const body = JSON.parse(String(init.body))
    calls.push(body)
    return response(results.get(body.method))
  })
  for (const call of [genesis, tip, live, median]) {
    const result = await post(call)
    assert.equal(result.status, 200)
    assert.equal(result.cors, undefined)
    assert.deepEqual(JSON.parse(result.text), { jsonrpc: '2.0', id: 1, result: results.get(call.method) })
  }
  assert.deepEqual(calls, [genesis, genesis, tip, genesis, tip, live, genesis, tip, median])
})

test('untrusted headers, paths, unsupported methods and extra parameters never reach the chain service', async t => {
  let sent = 0
  const post = await setup(t, async () => { sent++; return response(testnetChain) })
  const forbidden: Record<string, string>[] = [
    { Origin: 'null' }, { Host: 'localhost' }, { Referer: 'http://localhost/' }, { 'Sec-Fetch-Site': 'same-origin' },
    { Authorization: 'Bearer private' }, { Cookie: 'session' }, { 'X-Forwarded-For': '127.0.0.1' },
    { 'Content-Type': 'text/plain' }, { 'User-Agent': 'Mozilla/5.0' }, { Forwarded: 'for=127.0.0.1' },
  ]
  for (const headers of forbidden) assert.equal((await post(genesis, headers)).status, 403)
  assert.equal((await post(genesis, {}, '/?upstream=other')).status, 403)
  assert.equal((await post(genesis, {}, '/', 'OPTIONS')).status, 403)
  assert.equal((await post('x'.repeat(1025))).status, 403)
  for (const invalid of [
    null, [genesis], '{', { ...genesis, id: '1' }, { ...tip, extra: true }, { ...tip, jsonrpc: '1.0' },
    rpc('get_block_hash', ['0x1']), rpc('get_tip_header', [true]), rpc('get_block_median_time', ['0x0']),
    rpc('send_transaction', []), rpc('get_live_cell', [outpoint, false]), rpc('get_live_cell', [outpoint, true, true]),
    ...['0x00', 0, '-1', '0x100000000'].map(index => rpc('get_live_cell', [{ ...outpoint, index }, true])),
    rpc('get_live_cell', [{ ...outpoint, extra: 1 }, true]), rpc('get_live_cell', [{ ...outpoint, tx_hash: '0x' }, true]),
  ]) assert.equal((await post(invalid)).status, 400)
  assert.equal(sent, 0)
})

test('wrong network, stale tip, remote errors and oversize replies fail closed without reflecting upstream content', async t => {
  let responses: Response[] = []
  const post = await setup(t, async () => responses.shift() ?? response(testnetChain))
  const header = () => response({ hash, timestamp: at() })
  for (const sequence of [
    [response(hash)], [response(testnetChain), response({ hash, timestamp: at(-181_000) })],
    [response(testnetChain), response({ hash, timestamp: at(200_000) })],
    [Response.redirect('https://example.invalid/secret')], [new Response('secret', { status: 502 })],
    [Response.json({ jsonrpc: '2.0', id: 1, error: 'secret', result: testnetChain })],
    [Response.json({ jsonrpc: '2.0', id: 2, result: testnetChain })],
    [response('secret'.repeat(90_000))], [response(testnetChain), header(), response({ ...cell, status: 'dead' })],
    [response(testnetChain), header(), response({ status: 'live', cell: { output, data: { content: '0xf' } } })],
  ]) {
    responses = sequence
    const failure = await post(live)
    assert.equal(failure.status, 502)
    assert.doesNotMatch(failure.text, /secret|https:|0x/)
    assert.equal(responses.length, 0)
  }
  responses = [response(testnetChain), header(), response(at(-901_000))]
  assert.equal((await post(median)).status, 502)
})

test('timeouts abort the original operation and admission stays bounded under concurrent reads', async t => {
  let calls = 0
  const post = await setup(t, async (_, init) => {
    calls++
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('upstream aborted')), { once: true })
    })
  }, 300)
  const reads = await Promise.all(Array.from({ length: 5 }, () => post(tip)))
  assert.equal(calls, 4)
  assert.deepEqual(reads.map(r => r.status).sort(), [429, 504, 504, 504, 504])
})

test('a lost chain connection retries the same read once within the original deadline', async t => {
  const attempts: RequestInit[] = []
  const post = await setup(t, async (_, init) => {
    assert.ok(init)
    attempts.push(init)
    if (attempts.length === 2) return response(testnetChain)
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) })
  })
  assert.equal((await post(genesis)).status, 200)
  assert.equal(attempts[0].signal, attempts[1].signal)
  assert.equal(attempts[0].body, attempts[1].body)
  assert.equal((await post(genesis)).status, 502)
  assert.equal(attempts.length, 4)
})
