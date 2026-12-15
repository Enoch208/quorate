import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { display, football, pitch } from '@quorate/domain'
import { check, record } from '../fiber/rpc.ts'
import { validApprovalKey } from '../payments/mandate-signature.ts'
import { body, limitRequests } from '../phone/proxy.ts'
import { ownerOnly } from '../signer/config.ts'
import { digest, isPublicOrigin, match } from '../signer/request.ts'

type Settings = { bind: string; origin: string; certificate: string; key: string; code: string }
const links = ['wallet', 'invitation', 'practice', 'venue', 'weekly'] as const
const codes = ['practiceCode', 'venueCode', 'p01Code', 'p10Code', 'weeklyCode'] as const
const labels = ['device', 'game', 'gameStatus', 'weeklyStatus'] as const
export type OwnerStatus = Partial<Record<(typeof links | typeof codes | typeof labels)[number], string>> & {
  playerCodes?: Record<string, string>
  canBook?: boolean
  canCancel?: boolean
  canActivate?: boolean
}
type Actions = {
  status: () => Promise<OwnerStatus>
  activate: (publicKey: string) => Promise<void>
  team: (mode: 'BOOK' | 'CANCEL') => Promise<void>
}
type Session = { cookie: string; proof: string; until: number; review?: { token: string; terms: string; until: number } }
const fresh = () => randomBytes(32).toString('hex')
const source = (path: string) => readFileSync(new URL(path, import.meta.url))

function project(data: OwnerStatus, origin: string) {
  const out: OwnerStatus = {}
  for (const name of [...codes, ...labels]) {
    const value = data[name]
    if (!value) continue
    check(typeof value === 'string' && value.length <= 512)
    out[name] = value
  }
  for (const name of links) {
    const href = data[name]
    if (!href) continue
    const url = new URL(href)
    check(url.protocol === 'https:' && !url.username && !url.password && !url.search &&
      url.hostname === new URL(origin).hostname && url.origin !== origin)
    check(!url.hash || (name === 'wallet' && /^#pair=[a-f0-9]{32}$/.test(url.hash)))
    out[name] = url.href
  }
  if (data.playerCodes) {
    const players: Record<string, string> = {}
    for (const [name, code] of Object.entries(data.playerCodes)) {
      if (/^P(?:0[1-9]|1[01])$/.test(name) && typeof code === 'string' && code.length <= 128) players[name] = code
    }
    out.playerCodes = players
  }
  for (const key of ['canBook', 'canCancel', 'canActivate'] as const) out[key] = data[key] === true
  return out
}

function terms(s: OwnerStatus) {
  return digest(JSON.stringify([s.game, s.gameStatus, s.weekly, s.canBook, s.canCancel, s.canActivate]))
}

export function ownerHandler(cfg: Settings, actions: Actions) {
  const { bind, origin, code } = cfg
  check(isIPv4(bind) && /^100\.(?:6[4-9]|[789][0-9]|1[01][0-9]|12[0-7])\./.test(bind))
  check(isPublicOrigin(origin) && typeof code === 'string' && /^[a-f0-9]{32}$/.test(code))
  const { host, port } = new URL(origin)
  const route = `/owner-session/${port || '443'}/`
  const prefix = `__Secure-quorate-owner-${port || '443'}=`
  const cookie = (value: string) => `${prefix}${value}; Path=${route}; HttpOnly; Secure; SameSite=Strict; Max-Age=${value ? 1800 : 0}`
  const assets = new Map<string, [string, Buffer]>([
    ['/', ['text/html; charset=utf-8', source('owner.html')]],
    ['/owner.js', ['text/javascript', source('owner.js')]],
    ['/owner.css', ['text/css', source('owner.css')]],
    ['/dm.woff2', ['font/woff2', source('../../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-standard-normal.woff2')]],
    ['/inter.woff2', ['font/woff2', source('../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')]],
  ])
  const limit = limitRequests()
  let session: Session | undefined
  let busy = false
  return async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; form-action 'none'")
    const reply = (status: number, value: unknown = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    }
    const ip = req.socket.remoteAddress
    try {
      check(ip && req.headers.host === host && !req.headers.forwarded && !req.headers['x-forwarded-for'])
      const asset = assets.get(req.url || '')
      if (req.method === 'GET' && asset) {
        res.writeHead(200, { 'Content-Type': asset[0] }).end(asset[1])
        return
      }
      check(req.method === 'POST' && req.url === route)
      try { limit(ip, 90) } catch { return reply(429) }
      const data = record(JSON.parse(await body(req, origin, 1024)))
      const count = Object.keys(data).length
      if (data.action === 'login') {
        try { limit(`login/${ip}`, 6) } catch { return reply(429) }
        check(count === 2 && typeof data.code === 'string' && match(data.code, code))
        session = { cookie: fresh(), proof: fresh(), until: Date.now() + 1_800_000 }
        res.setHeader('Set-Cookie', cookie(session.cookie))
        return reply(200, { proof: session.proof, until: session.until })
      }
      const current = session
      const token = req.headers.cookie?.split(/;\s*/).find(item => item.startsWith(prefix))?.slice(prefix.length)
      check(current && current.until > Date.now() && token && match(token, current.cookie) &&
        typeof data.proof === 'string' && match(data.proof, current.proof))
      if (data.action === 'logout' && count === 2) {
        session = undefined
        res.setHeader('Set-Cookie', cookie(''))
        return reply(200)
      }
      if (busy) return reply(409)
      if (data.action === 'status' && count === 2) {
        try {
          const view = project(await actions.status(), origin)
          if (session !== current || current.until <= Date.now()) return reply(403)
          current.review = { terms: terms(view), token: fresh(), until: Date.now() + 180_000 }
          return reply(200, { ...view, review: current.review.token, checked: Date.now(),
            share: display(football[0].share), players: football[0].size, total: display(pitch) })
        } catch { return reply(503) }
      }
      const { action, mode, publicKey, confirmation } = data
      if (action === 'activate') {
        if (count !== 4 || typeof publicKey !== 'string' || !validApprovalKey(publicKey)) return reply(422)
      } else check(action === 'team' && count === 5 && (mode === 'BOOK' || mode === 'CANCEL') && confirmation === mode)
      const ticket = current.review
      if (!ticket || data.review !== ticket.token || ticket.until <= Date.now()) return reply(409)
      delete current.review
      busy = true
      try {
        const live = project(await actions.status(), origin)
        if (session !== current || Date.now() >= Math.min(ticket.until, current.until) || ticket.terms !== terms(live))
          return reply(409)
        if (action === 'activate' && live.canActivate && typeof publicKey === 'string') await actions.activate(publicKey)
        else if ((mode === 'BOOK' && live.canBook) || (mode === 'CANCEL' && live.canCancel)) await actions.team(mode)
        else return reply(409)
        return reply(200)
      } catch { return reply(503) } finally { busy = false }
    } catch { return reply(403) }
  }
}

export async function startOwner(cfg: Settings, actions: Actions) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  ownerOnly(cfg.key)
  const handler = ownerHandler(cfg, actions)
  const server = createServer({
    key: readFileSync(cfg.key), cert: readFileSync(cfg.certificate), requestTimeout: 15000, headersTimeout: 10000,
  }, handler)
  server.listen(Number(new URL(cfg.origin).port || 443), cfg.bind)
  await once(server, 'listening')
  return {
    stop: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  }
}
