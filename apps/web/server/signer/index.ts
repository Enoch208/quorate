import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { pathToFileURL } from 'node:url'
import { check, FiberError, record } from '../fiber/rpc.ts'
import { readConfig, requirePrivateNode } from './config.ts'
import { gateway } from './gateway.ts'
import { journal } from './journal.ts'
import { match } from './request.ts'
import { wallet } from './wallet.ts'

async function body(request: IncomingMessage) {
  check(request.headers['content-type'] === 'application/json', 'SIGNER_JSON')
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    check(length <= 65536, 'SIGNER_SIZE')
    chunks.push(chunk)
  }
  return record(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

const pageFiles = new Map([
  ['/', ['text/html; charset=utf-8', 'index.html']],
  ['/wallet.css', ['text/css', 'wallet.css']],
  ['/base.css', ['text/css', '../../app/base.css']],
  ['/client.js', ['text/javascript', 'client.ts']],
  ...['inter', 'dm-sans'].map((name): [string, string[]] =>
    [`/${name}.woff2`, ['font/woff2', `../../node_modules/@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`]]),
])

function serve(port: number, route: (req: IncomingMessage, path: string) => Promise<unknown>, origin?: string) {
  const files = new Map<string, { type: string; content: Buffer | string }>()
  if (origin) {
    for (const [path, [type, file]] of pageFiles) {
      const data = readFileSync(new URL(file, import.meta.url))
      let content: Buffer | string = data
      if (path === '/client.js') content = stripTypeScriptTypes(data.toString('utf8'))
      if (path === '/') content = data.toString('utf8').replace('__WALLET_ORIGIN__', origin)
      files.set(path, { type, content })
    }
  }
  const server = createServer({ requestTimeout: 12000, headersTimeout: 6000 }, async (req, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    res.setHeader('Content-Security-Policy', [
      "default-src 'none'", "connect-src 'self'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
      "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    ].join('; '))
    res.setHeader('Content-Type', 'application/json')
    try {
      check(req.headers.host === `127.0.0.1:${port}` && req.url, 'SIGNER_ORIGIN')
      const asset = files.get(req.url)
      if (asset && req.method === 'GET') {
        const site = req.headers['sec-fetch-site']
        const navigation = req.url === '/' && req.headers['sec-fetch-mode'] === 'navigate' &&
          req.headers['sec-fetch-dest'] === 'document'
        const source = req.headers.origin
        const local = site === 'same-origin' && source === `http://${req.headers.host}`
        check(navigation || local || ((!site || site === 'none' || site === 'same-origin') &&
          (!source || source === origin)), 'SIGNER_ORIGIN')
        res.setHeader('Content-Type', asset.type)
        res.end(asset.content)
        return
      }
      res.end(JSON.stringify(await route(req, req.url)))
    } catch (error) {
      const code = error instanceof FiberError ? error.code : 'SIGNER_UNAVAILABLE'
      res.writeHead(403).end(JSON.stringify({ error: code }))
    }
  })
  return new Promise<typeof server>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

export async function startSigner(path: string) {
  const config = readConfig(path)
  await requirePrivateNode(config.player)
  const state = journal(`${path}.sqlite`, config)
  const signer = wallet(config, state)
  const proxy = gateway(config, state)
  const servers: ReturnType<typeof createServer>[] = []
  try {
    servers.push(await serve(config.port, async (req, url) => {
      check(req.method === 'POST' && req.headers.origin === signer.origin &&
        req.headers['sec-fetch-site'] === 'same-origin' && req.headers['x-quorate-wallet'] === 'v1', 'SIGNER_ORIGIN')
      const data = await body(req)
      if (url === '/pair') {
        signer.pair(data.code, data.device)
        return { paired: true }
      }
      if (url === '/review') return signer.review(data.link, data.device)
      if (url === '/decide') return signer.decide(data.id, data.decision, data.signature)
      throw new FiberError('SIGNER_ROUTE')
    }, signer.origin))
    servers.push(await serve(config.gatewayPort, async (req, url) => {
      check(!req.headers.origin && match(req.headers.authorization ?? '', `Bearer ${config.gatewayToken}`), 'SIGNER_GATEWAY')
      const decision = /^\/decision\/(0x[0-9a-f]{64})$/.exec(url)
      if (req.method === 'GET' && decision) return { status: state.status(decision[1]) }
      check(req.method === 'POST' && url === '/', 'SIGNER_ROUTE')
      return proxy(await body(req))
    }))
  } catch (error) {
    for (const server of servers) server.close()
    state.close()
    throw error
  }
  return {
    origin: signer.origin,
    async stop() {
      await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))))
      state.close()
    },
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.umask(0o077)
  startSigner(process.argv[2]).then(({ origin, stop }) => {
    process.stdout.write(`Local Fiber testnet signer ready at ${origin}\n`)
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
  }, err => {
    process.stderr.write(`${err instanceof FiberError ? err.code : 'SIGNER_START_FAILED'}. Check the private configuration and local ports.\n`)
    process.exitCode = 1
  })
}
