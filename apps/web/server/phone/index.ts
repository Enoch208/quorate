import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { pathToFileURL } from 'node:url'
import { GameChanged, Problem } from '../payments/booking.ts'
import { type Profile, readProfile } from '../payments/config.ts'
import { connect, type DB } from '../payments/store.ts'
import { ownerOnly } from '../signer/config.ts'
import { isPublicOrigin } from '../signer/request.ts'
import { access, cookieName, deviceCookieName, teamCookieName, validateTeamOrigin } from './access.ts'
import { body, invitationPage, limitRequests, walletPage } from './proxy.ts'
import { weeklyAccess, weeklyCookieName } from './weekly.ts'
import { publicTeamOrigin } from '../../lib/team-origin.ts'
import { validatePublicTeam } from './team.ts'

type Settings = {
  bind: string
  certificate: string
  key: string
  profiles: string[]
  webPort: number
  signerPort?: number
  teamOrigin?: string
  publicTeamOrigin?: string
  listenPort?: number
}

async function invitation(req: IncomingMessage, res: ServerResponse, db: DB, profiles: Profile[], origin: string,
  port: number, limit: ReturnType<typeof limitRequests>, teamOrigin?: string) {
  const [p] = profiles
  const match = teamOrigin === publicTeamOrigin
    ? /^\/api\/team\?id=([a-f0-9]{48})$/.exec(req.url ?? '')
    : /^\/api\/testnet(?:\?id=([a-f0-9]{48}))?$/.exec(req.url ?? '')
  if (!match || (!p.standing && !match[1]) || !['GET', 'POST'].includes(req.method ?? ''))
    return invitationPage(req, res, port, Boolean(p.standing))
  if (teamOrigin && (req.headers['sec-fetch-site'] !== 'same-origin' || (req.headers.origin && req.headers.origin !== origin)))
    return res.writeHead(403).end()
  const id = match[1]
  const data = req.method === 'POST' ? JSON.parse(await body(req, origin, 2048)) : undefined
  if (teamOrigin === publicTeamOrigin && data?.action === 'login') limit('team-logins', 36)
  const name = teamOrigin ? teamCookieName : p.standing ? weeklyCookieName : p.device ? deviceCookieName : cookieName
  const token = credential(req.headers.cookie, name)
  const header = req.headers['x-quorate-actor']
  const actor = typeof header === 'string' ? header : undefined
  const { view, setCookie } = p.standing
    ? await weeklyAccess(db, p, id ?? null, token, data, actor)
    : await access(db, profiles, id, token, data, actor, teamOrigin)
  if (setCookie) res.setHeader('Set-Cookie', setCookie)
  res.writeHead(200).end(JSON.stringify(view))
}

function credential(cookies = '', name: string) {
  const prefix = `${name}=`
  const matches = cookies.split(/;\s*/).filter(v => v.startsWith(prefix))
  return matches.length === 1 ? matches[0].slice(prefix.length) : ''
}

function privateAddress(address = '') {
  const subnet = Number(address.split('.')[1])
  return isIPv4(address) && (address === '127.0.0.1' || (address.startsWith('100.') && subnet >= 64 && subnet < 128))
}

export function phoneOrigins(profiles: Profile[], webPort: number, signerPort?: number, teamOrigin?: string) {
  const [first] = profiles
  const port = (n?: number) => typeof n === 'number' && Number.isInteger(n) && n >= 1024 && n <= 65535
  if (teamOrigin !== undefined) {
    if (profiles.length !== 1 || !port(webPort) || signerPort !== undefined)
      throw new Error('Use a single venue profile for the player invitations.')
    return [validateTeamOrigin(first, teamOrigin, webPort)]
  }
  if (profiles.some(p => p.standing)) {
    if (profiles.length !== 1 || !port(webPort) || signerPort !== undefined || !first.standing ||
      !isPublicOrigin(first.standing.origin) || first.device || first.phoneOrigin || first.walletOrigin || first.practiceDigest)
      throw new Error('Use one dedicated weekly profile and an HTTPS approval origin.')
    return [first.standing.origin]
  }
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
  const { bind, profiles: files, webPort, signerPort, listenPort } = cfg
  const published = cfg.publicTeamOrigin !== undefined
  if (!privateAddress(bind) || !Array.isArray(files) || !files.length)
    throw new Error('Use a private network interface and a phone profile.')
  const profiles = files.map(file => readProfile(file))
  if (published && (bind !== '127.0.0.1' || profiles.length !== 1 || cfg.teamOrigin !== undefined ||
    signerPort !== undefined || !listenPort || !Number.isInteger(listenPort) || listenPort < 1024 ||
    listenPort > 65535 || listenPort === webPort || !Number.isInteger(webPort) || webPort < 1024 || webPort > 65535))
    throw new Error('Use an isolated loopback listener behind the public player site.')
  if (!published && listenPort !== undefined) throw new Error('Only the public player proxy needs a listener port.')
  const teamOrigin = cfg.publicTeamOrigin === undefined ? cfg.teamOrigin : validatePublicTeam(profiles[0], cfg.publicTeamOrigin)
  const origins = published ? [publicTeamOrigin] : phoneOrigins(profiles, webPort, signerPort, teamOrigin)
  if (profiles[0].standing && process.env.QUORATE_STANDING_NODE)
    throw new Error('Keep the managed node on the worker only.')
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
      if (published) res.setHeader('X-Robots-Tag', 'noindex, nofollow')
      try {
        if (published && (req.socket.remoteAddress !== '127.0.0.1' || req.headers.via !== undefined ||
          (req.headers.origin !== undefined && req.headers.origin !== origin))) return res.writeHead(403).end()
        if ((teamOrigin && !privateAddress(req.socket.remoteAddress)) || req.headers.host !== host || req.headersDistinct.host?.length !== 1 ||
          Object.keys(req.headers).some(k => k === 'forwarded' || k.startsWith('x-forwarded-'))) {
          res.writeHead(403).end()
          return
        }
        const source = req.socket.remoteAddress
        // The public proxy has one loopback address for all nine phones. Give
        // assets and 1.5-second polls their own budget, separate from logins.
        limit(`${index}/all/${source}`, published ? 1500 : 500)
        if (req.method === 'POST') {
          limit(`${index}/write/${source}`, published ? 120 : 30)
        }
        if (req.url === '/pair') limit(`pair/${source}`, 6)
        if (!index) await invitation(req, res, db, profiles, origin, webPort, limit, teamOrigin)
        else if (signerPort) await walletPage(req, res, signerPort, origin)
        else res.writeHead(403).end()
      } catch (error) {
        if (res.headersSent) return res.destroy()
        const client = error instanceof Problem || error instanceof SyntaxError
        res.writeHead(client ? 409 : 503).end(JSON.stringify({
          error: error instanceof Problem ? error.message : 'The phone service is unavailable. Refresh the invitation.',
          ...(error instanceof GameChanged && { refreshGame: true }),
        }))
      }
    })
    return { server, port: listenPort ?? Number(port || 443) }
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
