import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { check, hash, quantity, record, testnetChain } from '../fiber/rpc.ts'

const upstream = 'https://testnet.ckbapp.dev/'
const loopback = '127.0.0.1'
const port = 18476
const maxReply = 512 * 1024
const allowed = new Set(['host', 'content-type', 'content-length', 'accept', 'accept-encoding', 'connection', 'user-agent'])
const json = /^application\/json(?:\s*;\s*charset=utf-8)?$/i
const genesis = { method: 'get_block_hash', params: ['0x0'] }
const tip = { method: 'get_tip_header', params: [] }
type Read = { method: string; params: unknown[] }

function identify(req: IncomingMessage) {
  const { headers, socket } = req
  return req.method === 'POST' && req.url === '/' && socket.remoteAddress === loopback && socket.localAddress === loopback &&
    headers.host === `${loopback}:${socket.localPort}` && json.test(headers['content-type'] ?? '') &&
    !/mozilla|webkit|chrome|safari|firefox/i.test(headers['user-agent'] ?? '') &&
    req.rawHeaders.length === Object.keys(headers).length * 2 && Object.keys(headers).every(key => allowed.has(key)) &&
    Number(headers['content-length']) > 0 && Number(headers['content-length']) <= 1024
}

async function read(req: IncomingMessage): Promise<Read> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const bytes of req) {
    size += bytes.length
    check(size <= 1024)
    chunks.push(bytes)
  }
  check(size === Number(req.headers['content-length']))
  const data = record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))))
  const { method, params } = data
  check(Object.keys(data).length === 4 && data.jsonrpc === '2.0' && data.id === 1 && Array.isArray(params))
  if (method === genesis.method && params.length === 1 && params[0] === '0x0') return genesis
  if (method === tip.method && !params.length) return tip
  if (method === 'get_block_median_time' && params.length === 1) return { method, params: [hash(params[0])] }
  check(method === 'get_live_cell' && params.length === 2 && params[1] === true)
  const point = record(params[0])
  check(Object.keys(point).length === 2 && quantity(point.index) <= 0xffffffffn)
  return { method, params: [{ tx_hash: hash(point.tx_hash), index: point.index }, true] }
}

function bytes(value: unknown) {
  check(typeof value === 'string' && /^0x(?:[0-9a-f]{2})*$/.test(value))
  return value
}

function script(input: unknown) {
  const { code_hash, hash_type, args } = record(input)
  check(typeof hash_type === 'string' && ['data', 'type', 'data1', 'data2'].includes(hash_type))
  return { code_hash: hash(code_hash), hash_type, args: bytes(args) }
}

function liveCell(input: unknown) {
  const { status, cell } = record(input)
  check(status === 'live')
  const body = record(cell)
  const { capacity, lock, type } = record(body.output)
  check(quantity(capacity) < 1n << 64n)
  const output = { capacity, lock: script(lock), type: type === null ? null : script(type) }
  return { status, cell: { output, data: { content: bytes(record(body.data).content) } } }
}

function recent(time: unknown, tolerance: number) {
  check(Math.abs(Date.now() - Number(quantity(time))) < tolerance)
  return time
}

async function result(response: Response) {
  check(response.status === 200 && !response.redirected && (!response.url || response.url === upstream) &&
    json.test(response.headers.get('content-type') ?? '') && response.body)
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let body = ''
  try {
    check(Number(response.headers.get('content-length') ?? 0) <= maxReply)
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      check(size <= maxReply)
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
  const data = record(JSON.parse(body + decoder.decode()))
  check(data.jsonrpc === '2.0' && data.id === 1 && !('error' in data) && 'result' in data)
  return data.result
}

async function verified(read: Read, send: typeof fetch, signal: AbortSignal) {
  async function request(call: Read) {
    const fetchRead = () => send(upstream, {
      method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'omit', signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...call }),
    })
    // On a dropped connection retry only the same read, within its original deadline.
    // A response with missing or contradictory chain evidence must still fail closed.
    const response = await fetchRead().catch(error => {
      const code = error instanceof TypeError && error.cause instanceof Error
        ? (error.cause as NodeJS.ErrnoException).code : undefined
      if (signal.aborted || !code || !['ETIMEDOUT', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(code)) throw error
      return fetchRead()
    })
    return result(response)
  }
  check(await request(genesis) === testnetChain)
  if (read === genesis) return testnetChain
  const header = record(await request(tip))
  const current = { hash: hash(header.hash), timestamp: recent(header.timestamp, 180_000) }
  if (read === tip) return current
  const value = await request(read)
  return read.method === 'get_live_cell' ? liveCell(value) : recent(value, 900_000)
}

function reply(res: ServerResponse, status: number, value?: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close',
    'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
  })
  const body = status === 200 ? { result: value } : { error: { code: -32000, message: 'Testnet read unavailable.' } }
  res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }))
}

export function chainProxy(send: typeof fetch = fetch, timeout = 15_000) {
  let active = 0
  const server = createServer({ maxHeaderSize: 4096, headersTimeout: 4000, requestTimeout: 5000 }, async (req, res) => {
    if (!identify(req)) return reply(res, 403)
    if (active >= 4) return reply(res, 429)
    active++
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)])
    let valid = false
    try {
      const input = await read(req)
      valid = true
      reply(res, 200, await verified(input, send, signal))
    } catch {
      if (!res.destroyed) reply(res, !valid ? 400 : signal.aborted ? 504 : 502)
    } finally {
      controller.abort()
      active--
    }
  })
  server.maxConnections = 8
  server.setTimeout(20_000)
  server.on('checkContinue', (_, res) => reply(res, 403))
  return server
}

if (import.meta.main) {
  if (process.argv.length !== 2 || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    throw new Error('Start chain.ts with no arguments and enable TLS verification.')
  const server = chainProxy()
  server.on('error', () => {
    process.stderr.write('The local testnet reader could not listen on its loopback port.\n')
    process.exitCode = 1
  })
  server.listen(port, loopback, () => process.stdout.write(`CKB testnet reads only on ${loopback}:${port}\n`))
}
