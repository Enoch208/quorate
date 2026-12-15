import { timingSafeEqual } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { isAbsolute } from 'node:path'
import { check, endpoint, hash, quantity, record, testnetChain } from '../fiber/rpc.ts'

function privateText(path: unknown) {
  check(typeof path === 'string' && isAbsolute(path))
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid?.() && !(stat.mode & 0o077)
      && stat.size > 0 && stat.size < 16384)
    return readFileSync(fd, 'utf8').trim()
  } finally { closeSync(fd) }
}

type Binding = { bearer: string; tenant: string; root: string; trampoline: string }
type Provider = { verify: () => Promise<bigint>; rpc: (action: 'lsp_register_tenant', body: Record<string, unknown>) => Promise<unknown> }
const key = /^0[23][0-9a-f]{64}$/

async function registration(request: IncomingMessage, binding: Binding) {
  check(request.method === 'POST' && request.url === '/register'
    && !request.headers.origin && !request.headers['sec-fetch-site']
    && request.headers['content-type']?.split(';')[0] === 'application/json'
    && !request.headers['transfer-encoding'] && !request.headers['content-encoding'])
  const token = Buffer.from(request.headers.authorization ?? '')
  const secret = Buffer.from(`Bearer ${binding.bearer}`)
  check(token.length === secret.length && timingSafeEqual(token, secret))
  const length = Number(request.headers['content-length'])
  check(Number.isSafeInteger(length) && length > 0 && length <= 1024)
  const data: Buffer[] = []
  for await (const chunk of request) data.push(chunk)
  const fields = record(JSON.parse(Buffer.concat(data).toString('utf8')))
  check(Object.keys(fields).length === 4 && fields.root_signer_pubkey === binding.root
    && typeof fields.signature === 'string' && /^[a-f0-9]{128}$/.test(fields.signature))
  hash(fields.request_id)
  const signedAt = quantity(fields.signed_at)
  const now = BigInt(Date.now())
  check(signedAt >= now - 60_000n && signedAt <= now + 10_000n)
  return fields
}

// Bind one locally enrolled SDK identity per listener. The LSP verifies the proof
// and persists single-use request IDs, including across a gateway restart.
export function registrationServer(binding: Binding, provider: Provider) {
  check(key.test(binding.root) && key.test(binding.trampoline) && binding.root !== binding.trampoline &&
    typeof binding.tenant === 'string' && binding.tenant.length > 0 && /^[a-f0-9]{64}$/.test(binding.bearer))
  let busy = false
  return createServer({ requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 4096 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Type', 'application/json')
    response.setHeader('Connection', 'close')
    const fail = (code: number) => response.writeHead(code).end('{"error":"Registration unavailable"}')
    if (busy) return fail(429)
    let validated = false
    busy = true
    try {
      const fields = await registration(request, binding)
      validated = true
      await provider.verify()
      const result = record(await provider.rpc('lsp_register_tenant', fields))
      const tenant = record(result.tenant)
      check(tenant.root_signer_pubkey === binding.root && tenant.tenant_id === binding.tenant
        && typeof tenant.invoice_pubkey === 'string' && key.test(tenant.invoice_pubkey)
        && ![binding.root, binding.trampoline].includes(tenant.invoice_pubkey)
        && typeof result.access_token === 'string' && result.access_token.length >= 32
        && quantity(result.expires_at_ms) > BigInt(Date.now() + 60_000))
      response.end(JSON.stringify({ tenant, access_token: result.access_token, expires_at_ms: result.expires_at_ms }))
    } catch { fail(validated ? 502 : 403) }
    finally { busy = false }
  })
}

if (import.meta.main) {
  try {
    const config = record(JSON.parse(privateText(process.env.QUORATE_HOSTED_REGISTRATION)))
    const { port, rpc, tenant, root, trampoline } = config
    check(config.chain === testnetChain && typeof tenant === 'string' && typeof root === 'string' && typeof trampoline === 'string')
    for (const n of [port, rpc]) check(typeof n === 'number' && Number.isInteger(n) && n > 1023 && n < 65536)
    check(port !== rpc && typeof port === 'number')
    const bearer = privateText(config.enrollment)
    const token = privateText(config.credential)
    check(token.length > 64 && token !== bearer)
    const provider = endpoint({ url: `http://127.0.0.1:${rpc}`, key: trampoline, token })
    const server = registrationServer({ bearer, tenant, root, trampoline }, provider)
    await provider.verify()
    server.on('error', () => { process.exitCode = 1; console.error('Registration listener unavailable.') })
    server.listen(port, '127.0.0.1', () => console.log('Private testnet registration ready.'))
  } catch {
    process.exitCode = 1
    console.error('Check the registration binding, testnet provider and private credentials.')
  }
}
