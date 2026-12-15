import { ECDH, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'

export const testnetChain = '0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606'
export type NodeConfig = { url: string; key: string; token?: string }
type Method = 'node_info' | 'list_channels' | 'new_invoice' | 'parse_invoice' | 'get_invoice'
  | 'get_payment' | 'send_payment' | 'settle_invoice' | 'cancel_invoice'
  | 'lsp_register_tenant' | 'list_peers' | 'connect_peer' | 'open_channel' | 'accept_channel'
type Fields = Record<string, unknown>

export class FiberError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
    this.name = 'FiberError'
  }
}

export function check(valid: unknown, code = 'FIBER_SCHEMA'): asserts valid {
  if (!valid) throw new FiberError(code)
}

export function record(input: unknown): Fields {
  check(input !== null && typeof input === 'object' && !Array.isArray(input))
  return input as Fields
}

export function quantity(input: unknown): bigint {
  check(typeof input === 'string' && /^0x(?:0|[1-9a-f][0-9a-f]{0,31})$/.test(input))
  return BigInt(input)
}

export function hash(input: unknown): string {
  check(typeof input === 'string' && /^0x[a-f0-9]{64}$/.test(input), 'FIBER_HASH')
  return input
}

export function hex(n: bigint): string {
  check(typeof n === 'bigint' && n > 0n && n < 1n << 128n, 'FIBER_AMOUNT')
  return `0x${n.toString(16)}`
}

function privateUrl(value: string, token?: string) {
  check(URL.canParse(value), 'FIBER_ENDPOINT')
  const url = new URL(value)
  const host = url.hostname
  const local = host === '[::1]' || host === 'localhost' || host === '127.0.0.1'
  const privateIp = isIP(host) === 4 && /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host)
  check(!url.username && !url.password && !url.search && !url.hash, 'FIBER_ENDPOINT')
  check(token === undefined || (typeof token === 'string' && /^[A-Za-z0-9_+=./-]+$/.test(token)), 'FIBER_TOKEN')
  check((local && ['http:', 'https:'].includes(url.protocol))
    || (privateIp && url.protocol === 'https:' && token), 'FIBER_ENDPOINT')
  return url.href
}

async function read(response: Response): Promise<unknown> {
  const max = 2_097_152
  check(response.ok && response.body, 'FIBER_HTTP')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let count = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return JSON.parse(text + decoder.decode())
    count += value.byteLength
    if (count > max) {
      await reader.cancel()
      throw new FiberError('FIBER_RESPONSE_LIMIT')
    }
    text += decoder.decode(value, { stream: true })
  }
}

function validKey(key: unknown): asserts key is string {
  check(typeof key === 'string' && /^0[23][0-9a-f]{64}$/.test(key), 'FIBER_NODE_KEY')
  try {
    ECDH.convertKey(key, 'secp256k1', 'hex', 'hex', 'compressed')
  } catch {
    throw new FiberError('FIBER_NODE_KEY')
  }
}

function connect(url: string, token?: string) {
  const address = privateUrl(url, token)
  async function rpc(method: Method, fields?: Fields): Promise<unknown> {
    const id = randomUUID()
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params: fields ? [fields] : [] })
    let reply: Fields
    try {
      const response = await fetch(address, {
        method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body,
      })
      reply = record(await read(response))
    } catch (error) {
      if (error instanceof FiberError) throw error
      throw new FiberError('FIBER_UNREACHABLE')
    }
    check(reply.jsonrpc === '2.0' && reply.id === id, 'FIBER_RESPONSE_ID')
    if ('error' in reply) {
      check(!('result' in reply))
      const error = record(reply.error)
      if (error.code === -32999) throw new FiberError('FIBER_RPC_AUTH')
      const absent = `PaymentSessionKey { payment_hash: Hash256(${fields?.payment_hash}), upstream_tlc_key: None }`
      if (error.code === -32000 && method === 'get_payment'
        && error.message === `InvalidParameter: Payment session not found: ${absent}`) return null
      if (error.code === -32000 && method === 'get_invoice' && error.message === 'invoice not found') return null
      throw new FiberError(`FIBER_RPC_${method.toUpperCase()}`)
    }
    check('result' in reply && (reply.result !== null || method === 'connect_peer'))
    return reply.result
  }

  async function nodeInfo() {
    const data = record(await rpc('node_info'))
    check(data.version === '0.11.0-rc2', 'FIBER_VERSION')
    check(data.chain_hash === testnetChain, 'FIBER_NETWORK')
    return data
  }
  return { address, rpc, nodeInfo }
}

export async function localInfo(url: string, token?: string) {
  const client = connect(url, token)
  check(['[::1]', '127.0.0.1', 'localhost'].includes(new URL(client.address).hostname), 'FIBER_LOCAL_ONLY')
  const info = await client.nodeInfo()
  validKey(info.pubkey)
  return { key: info.pubkey, addresses: info.addresses, script: info.default_funding_lock_script }
}

export function endpoint({ url, key, token }: NodeConfig) {
  validKey(key)
  const { rpc, address, nodeInfo } = connect(url, token)
  async function identity() {
    const info = await nodeInfo()
    check(info.pubkey === key, 'FIBER_IDENTITY')
    return info
  }
  async function verify() {
    return quantity((await identity()).tlc_min_value)
  }

  return { address, key, rpc, verify, identity }
}

export type Endpoint = ReturnType<typeof endpoint>
