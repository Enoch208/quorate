import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { isAbsolute } from 'node:path'
import { GameChanged, Problem } from '../payments/booking.ts'
import { type Profile, readProfile } from '../payments/config.ts'
import { connect } from '../payments/store.ts'
import { ownerOnly } from '../signer/config.ts'
import { isPublicOrigin } from '../signer/request.ts'
import { visitorAccess } from './visitor.ts'
import { deskAccess } from './desk-access.ts'
import { playerInviteCode, validateTeamOrigin } from './access.ts'
import { invitedPlayers, validatePublicTeam } from './team.ts'
import { body, invitationPage, limitRequests } from './proxy.ts'

type Settings = {
  bind: string
  certificate: string
  key: string
  profile: string
  origin: string
  webPort: number
  listenPort?: number
  teamOrigin?: string
  publicTeamOrigin?: string
}

function deskSource(ip = '', judge = false) {
  if (judge) return ip === '127.0.0.1'
  const subnet = Number(ip.split('.')[1])
  return isIPv4(ip) && (ip === '127.0.0.1' || (ip.startsWith('100.') && subnet >= 64 && subnet < 128))
}

export function deskOrigin(p: Profile, cfg: Pick<Settings, 'origin' | 'bind' | 'webPort' | 'listenPort'>) {
  const { origin, bind, webPort, listenPort } = cfg
  const port = (value?: number) => typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535
  if (!isPublicOrigin(origin) || !port(webPort) || !deskSource(bind, !!p.judge) ||
    p.standing || !(p.operatorDesk || (p.inventory?.practice && p.practiceDigest)))
    throw new Error('Use a dedicated private practice or operator profile.')
  const url = new URL(origin)
  if (p.judge) {
    if (origin !== p.judge.origin || p.operatorDesk || p.device || p.walletOrigin || p.phoneOrigin ||
      !port(listenPort) || listenPort === webPort || listenPort === 8750 || listenPort === 8751)
      throw new Error('Choose a dedicated loopback port and the configured judge origin.')
    return url
  }
  if (!p.phoneOrigin || !p.walletOrigin || url.hostname !== new URL(p.phoneOrigin).hostname || (bind === '127.0.0.1' && url.hostname !== bind) ||
    Number(url.port) < 1024 || Number(url.port) === webPort ||
    [p.phoneOrigin, p.walletOrigin].some(other => new URL(other).port === url.port))
    throw new Error('Choose a separate HTTPS port on the private invitation host.')
  return url
}

export async function startDesk(path: string) {
  if (process.env.QUORATE_ENABLE_TESTNET !== '1' || process.env.QUORATE_STANDING_NODE)
    throw new Error('Private desk is disabled.')
  ownerOnly(path)
  const settings: Settings = JSON.parse(readFileSync(path, 'utf8'))
  const { bind, certificate, key, profile, origin, webPort } = settings
  ownerOnly(profile)
  ownerOnly(key)
  if (!isAbsolute(certificate)) throw new Error('Use an absolute certificate path.')
  const p = readProfile(profile)
  const url = deskOrigin(p, settings)
  if ((settings.publicTeamOrigin !== undefined && settings.teamOrigin !== undefined) ||
    (p.independent && settings.publicTeamOrigin === undefined))
    throw new Error('Choose one invitation site.')
  const teamOrigin = settings.publicTeamOrigin !== undefined ? validatePublicTeam(p, settings.publicTeamOrigin)
    : settings.teamOrigin === undefined ? undefined : validateTeamOrigin(p, settings.teamOrigin, webPort)
  if (teamOrigin === origin) throw new Error('Use separate player and staff ports.')
  const judge = !!p.judge
  const tls = { cert: readFileSync(certificate), key: readFileSync(key) }
  const db = connect(p.database)
  const staff = judge ? null : deskAccess(db, p, origin)
  const access = staff ?? visitorAccess(db, p, origin)
  const limit = limitRequests()
  const server = createServer({ ...tls, requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Type', 'application/json')
    try {
      const source = req.socket.remoteAddress
      if (judge && (req.headersDistinct.host?.length !== 1 || req.headers.via !== undefined ||
        (req.headers.origin !== undefined && req.headers.origin !== origin))) return res.writeHead(403).end()
      if (!deskSource(source, judge) || req.headers.host !== url.host || Object.keys(req.headers).some(k =>
        k === 'forwarded' || k.startsWith('x-forwarded-'))) return res.writeHead(403).end()
      limit(`all/${source}`, 500)
      if (req.method === 'GET' && req.url === '/') return res.writeHead(303, { Location: judge ? '/live' : '/dashboard/testnet' }).end()
      // Only the authenticated operator can hand out one game's player credentials.
      // Keep them out of the pooled game view, invitation URL, logs and history.
      const code = teamOrigin && !judge && /^\/api\/player-code\?id=([a-f0-9]{48})$/.exec(req.url ?? '')
      if (code && staff && req.method === 'POST') {
        if (req.headers['x-quorate-actor'] !== 'V') return res.writeHead(403).end()
        limit(`handoff/${source}`, 30)
        const input = JSON.parse(await body(req, origin, 256))
        if (!input || typeof input.seat !== 'string' || !invitedPlayers(p).includes(input.seat) || Object.keys(input).length !== 1)
          throw new Problem('Choose a player on this invitation.')
        const { view } = await staff(code[1], req.headers.cookie)
        const slot = view.game?.inventory
        if (view.actor !== 'V' || view.game?.id !== code[1] || !slot?.calendarReference || slot.practice)
          return res.writeHead(403).end()
        return res.writeHead(200).end(JSON.stringify({ seat: input.seat, code: playerInviteCode(p, code[1], input.seat) }))
      }
      const api = /^\/api\/testnet(?:\?id=([a-f0-9]{48}))?$/.exec(req.url ?? '')
      if (!api || (req.method !== 'GET' && req.method !== 'POST')) {
        await invitationPage(req, res, webPort, true, judge)
        return
      }
      if (req.headers['sec-fetch-site'] !== 'same-origin' || (req.headers.origin && req.headers.origin !== origin))
        return res.writeHead(403).end()
      let input: unknown
      if (req.method === 'POST') {
        limit(`post/${source}`, 60)
        input = JSON.parse(await body(req, origin, 2048))
        if (input && typeof input === 'object' && 'action' in input &&
          (input.action === 'login' || (judge && input.action === 'start'))) limit(`login/${source}`, 12)
      }
      const actor = req.headers['x-quorate-actor']
      const { view, setCookie } = await access(api[1] ?? null, req.headers.cookie, input, typeof actor === 'string' ? actor : undefined)
      if (teamOrigin && !judge && 'operatorDesk' in view && view.operatorDesk && view.actor === 'V' &&
        view.game?.inventory?.calendarReference && !view.game.inventory.practice) view.teamOrigin = teamOrigin
      if (setCookie) res.setHeader('Set-Cookie', setCookie)
      res.writeHead(200).end(JSON.stringify(view))
    } catch (error) {
      if (res.headersSent) return res.destroy()
      const client = error instanceof Problem || error instanceof SyntaxError
      res.writeHead(client ? 409 : 503).end(JSON.stringify({
        ...(error instanceof GameChanged && { refreshGame: true }),
        error: error instanceof Problem ? error.message : judge ? 'We couldn’t verify the game. Refresh to check the latest payments.' :
          'Refresh the private desk and check the latest booking.',
      }))
    }
  })
  server.setTimeout(30_000)
  async function stop() {
    if (server.listening) await new Promise<void>(done => server.close(() => done()))
    await db.end()
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(judge ? settings.listenPort : Number(url.port), bind, resolve)
    })
  } catch (error) {
    await stop()
    throw error
  }
  return { stop }
}

if (import.meta.main) {
  startDesk(process.argv[2]).then(({ stop }) => {
    process.stdout.write('Private testnet desk ready.\n')
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  }).catch(() => {
    process.stderr.write('Desk unavailable. Check the private profile, TLS files, address and ports.\n')
    process.exitCode = 1
  })
}
