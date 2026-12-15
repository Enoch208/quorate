import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { pathToFileURL } from 'node:url'
import { Problem } from '../payments/booking.ts'
import { type Profile, readProfile } from '../payments/config.ts'
import { connect, type DB } from '../payments/store.ts'
import { ownerOnly } from '../signer/config.ts'
import { access, cookieName, deviceCookieName, phoneCommand } from './access.ts'
import { body, invitationPage, limitRequests, walletPage } from './proxy.ts'

type Settings = {
  bind: string
  certificate: string
  key: string
  profiles: string[]
  webPort: number
  signerPort?: number
}

async function invitation(req: IncomingMessage, res: ServerResponse, db: DB, profiles: Profile[], origin: string, port: number) {
  const match = /^\/api\/testnet\?id=([a-f0-9]{48})$/.exec(req.url ?? '')
  if (!match || !['GET', 'POST'].includes(req.method ?? '')) return invitationPage(req, res, port)
  const id = match[1]
  const input = req.method === 'POST' ? phoneCommand(JSON.parse(await body(req, origin, 2048)), id) : undefined
  const name = credential(req.headers.cookie, profiles[0]?.device)
  const actor = req.headers['x-quorate-actor']
  const { view, setCookie } = await access(db, profiles, id, name, input, typeof actor === 'string' ? actor : undefined)
  if (setCookie) res.setHeader('Set-Cookie', setCookie)
  res.writeHead(200).end(JSON.stringify(view))
}

function credential(cookies = '', device?: boolean) {
  const prefix = `${device ? deviceCookieName : cookieName}=`
  return cookies.split(/;\s*/).find(v => v.startsWith(prefix))?.slice(prefix.length) ?? ''
}

export function phoneOrigins(profiles: Profile[], webPort: number, signerPort?: number) {
  const [first] = profiles
  const port = (n?: number) => typeof n === 'number' && Number.isInteger(n) && n >= 1024 && n <= 65535
  if (!first || !port(webPort) || (!first.device && (!port(signerPort) || webPort === signerPort)))
    throw new Error('Check the private invitation and signer ports.')
  const { database, phoneOrigin, walletOrigin, device } = first
  if (!phoneOrigin || !walletOrigin || profiles.some(p => p.device !== device ||
    p.database !== database || p.phoneOrigin !== phoneOrigin || p.walletOrigin !== walletOrigin))
    throw new Error('Phone profiles must share the same private network and wallet type.')
  return device ? [phoneOrigin] : [phoneOrigin, walletOrigin]
}

export async function startPhone(path: string) {
  if (process.env.QUORATE_ENABLE_TESTNET !== '1') throw new Error('Phone signing is disabled.')
  ownerOnly(path)
  const cfg: Settings = JSON.parse(readFileSync(path, 'utf8'))
  const { bind, profiles: files, webPort, signerPort } = cfg
  const subnet = Number(bind.split('.')[1])
  if (!isIPv4(bind) || !(bind === '127.0.0.1' || (bind.startsWith('100.') && subnet >= 64 && subnet < 128)) ||
    !Array.isArray(files) || !files.length)
    throw new Error('Use a private network interface and a phone profile.')
  const profiles = files.map(file => readProfile(file))
  const origins = phoneOrigins(profiles, webPort, signerPort)
  ownerOnly(cfg.key)
  const tls = { cert: readFileSync(cfg.certificate), key: readFileSync(cfg.key) }
  const db = connect(profiles[0].database)
  const limit = limitRequests()
  const servers = origins.map((origin, index) => {
    const { host, port } = new URL(origin)
    const server = createServer({ ...tls, requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('Content-Type', 'application/json')
      try {
        if (req.headers.host !== host || req.headers.forwarded || req.headers['x-forwarded-for']) {
          res.writeHead(403).end()
          return
        }
        const source = req.socket.remoteAddress
        limit(`${index}/all/${source}`, 500)
        if (req.method === 'POST') limit(`${index}/write/${source}`, 30)
        if (req.url === '/pair') limit(`pair/${source}`, 6)
        if (!index) await invitation(req, res, db, profiles, origin, webPort)
        else if (signerPort) await walletPage(req, res, signerPort, origin)
        else res.writeHead(403).end()
      } catch (error) {
        if (res.headersSent) return res.destroy()
        const client = error instanceof Problem || error instanceof SyntaxError
        res.writeHead(client ? 409 : 503).end(JSON.stringify({
          error: error instanceof Problem ? error.message : 'The phone service is unavailable. Refresh the invitation.',
        }))
      }
    })
    return { server, port: Number(port || 443) }
  })
  async function stop() {
    await Promise.all(servers.map(({ server }) => new Promise<void>(done => {
      if (server.listening) server.close(() => done())
      else done()
    })))
    await db.end()
  }
  try {
    for (const { server, port } of servers) {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, bind, resolve)
      })
    }
  } catch (error) {
    await stop()
    throw error
  }
  return { stop }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startPhone(process.argv[2]).then(({ stop }) => {
    process.stdout.write('Private phone invitation ready.\n')
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  }).catch(() => {
    process.stderr.write('Phone service could not start. Check the testnet profiles, private address and certificate.\n')
    process.exitCode = 1
  })
}
