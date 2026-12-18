import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isIPv4, type Socket } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { publicTeamOrigin } from '../../lib/team-origin.ts'
import { check, type NodeConfig } from '../fiber/rpc.ts'
import { ownerOnly } from '../signer/config.ts'
import { digest, isPublicOrigin, match } from '../signer/request.ts'
import { bridge, gateway } from './bridge.ts'
import { pairingOpen, scopeFor, validPairingCode } from './records.ts'

type Config = {
  origin: string; bind: string; venue: NodeConfig; peerPort: number; gatewayPort: number
  token: string; code: string; cert: string; key: string; phoneOrigin?: string; pairUntil?: number
  actor?: string; listenPort?: number
}

const valid = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const port = (n: number) => Number.isInteger(n) && n > 0 && n <= 65535

export function settings(args: string[]) {
  const independent = args[0] === '--independent'
  const files = independent ? args.slice(1) : args
  check(files.length === (independent ? 10 : 1))
  const configs = files.map((path, i) => {
    ownerOnly(path)
    const cfg: Config = JSON.parse(readFileSync(path, 'utf8'))
    check(isPublicOrigin(cfg.origin) && valid(cfg.token) && typeof cfg.code === 'string' &&
      /^[a-f0-9]{32}$/.test(cfg.code) && port(cfg.gatewayPort) && port(cfg.peerPort))
    const url = new URL(cfg.origin)
    if (independent) {
      check(cfg.bind === '127.0.0.1' && cfg.actor === `P${String(i + 1).padStart(2, '0')}` &&
        cfg.listenPort && port(cfg.listenPort) && cfg.listenPort >= 1024 && cfg.gatewayPort >= 1024 &&
        cfg.phoneOrigin === publicTeamOrigin && url.hostname !== new URL(publicTeamOrigin).hostname &&
        Number.isSafeInteger(cfg.pairUntil) && cfg.venue.token !== cfg.token &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(cfg.venue.url).hostname))
    } else {
      check(cfg.actor === undefined && cfg.listenPort === undefined && url.port && isIPv4(cfg.bind) &&
        /^100\.(?:6[4-9]|[789][0-9]|1[01][0-9]|12[0-7])\.(?:\d{1,3}\.)\d{1,3}$/.test(cfg.bind))
      if (cfg.phoneOrigin) check(isPublicOrigin(cfg.phoneOrigin) &&
        new URL(cfg.phoneOrigin).hostname === url.hostname && cfg.phoneOrigin !== cfg.origin)
    }
    return { path, cfg }
  })
  const first = configs[0].cfg
  ownerOnly(first.key)
  if (independent) {
    const ports = [first.listenPort, first.peerPort, Number(new URL(first.venue.url).port)]
    for (const { cfg } of configs) {
      check(['origin', 'cert', 'key', 'listenPort', 'peerPort', 'venue'].every(k =>
        isDeepStrictEqual(first[k as keyof Config], cfg[k as keyof Config])))
      ports.push(cfg.gatewayPort)
    }
    check(new Set(ports).size === ports.length && new Set(configs.map(c => c.cfg.token)).size === 10 &&
      new Set(configs.map(c => c.cfg.code)).size === 10)
  }
  return configs
}

function openSeat({ path, cfg }: ReturnType<typeof settings>[number]) {
  const dbPath = `${path}.sqlite`
  const resumeOnly = (cfg.actor || process.env.QUORATE_RENEW_UNUSED_PAIRING === '1') && !pairingOpen(cfg)
  if (!resumeOnly && !existsSync(dbPath)) {
    check(!existsSync(`${path}.accept`) && !existsSync(`${path}.channel`))
    writeFileSync(dbPath, '', { flag: 'wx', mode: 0o600 })
  }
  ownerOnly(dbPath)
  const db = new DatabaseSync(dbPath)
  const scope = scopeFor(cfg)
  if (!resumeOnly) {
    db.exec(`CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY, scope TEXT, auth TEXT, pubkey TEXT, funding TEXT);
      CREATE TABLE IF NOT EXISTS onboarding(id INTEGER PRIMARY KEY CHECK(id=1), funded INTEGER DEFAULT 0, invitation TEXT);
      INSERT OR IGNORE INTO onboarding(id) VALUES(1);
      CREATE TABLE IF NOT EXISTS decisions(hash TEXT PRIMARY KEY, decision TEXT, game TEXT, amount TEXT, recorded INTEGER)`)
    db.prepare('INSERT OR IGNORE INTO binding(id,scope) VALUES(1,?)').run(scope)
  }
  const read = db.prepare('SELECT * FROM binding WHERE id=1')
  const binding = () => read.get()
  check(binding()?.scope === scope)
  const link = bridge()
  const local = gateway(link, db, cfg.token, cfg.actor)
  let session = ''
  let expires = 0
  let bootstrap = ''
  let until = 0
  return {
    path, cfg, db, binding, link, local, tunnels: new Set<Socket>(),
    bootstrap() {
      bootstrap = randomBytes(32).toString('hex')
      until = Date.now() + 120_000
      return bootstrap
    },
    preflight: (value: string) => until > Date.now() && pairingOpen(cfg) && match(bootstrap, value),
    issue(auth: string) {
      bootstrap = ''
      until = 0
      expires = Date.now() + 43_200_000
      session = randomBytes(32).toString('hex')
      return cfg.actor ? session : auth
    },
    active: (value: string) => cfg.actor
      ? expires > Date.now() && match(session, value)
      : binding()?.auth === digest(value),
  }
}

export function registry(configs: ReturnType<typeof settings>) {
  const seats = configs.map(openSeat)
  const prefix = `__Host-device-${new URL(seats[0].cfg.origin).port || 443}=`
  function authenticated(cookie = '', forSdk = false) {
    const pairs = cookie.split(/;\s*/).filter(c => c.startsWith(prefix))
    const value = pairs[0]?.slice(prefix.length)
    if (pairs.length !== 1 || !valid(value)) return
    return seats.find(s => s.active(value) || (forSdk && s.preflight(value)))
  }
  function available(code: unknown) {
    return seats.find(s => s.binding()?.auth === null && validPairingCode(s.cfg, code))
  }
  function signIn(auth: unknown, code: unknown, actor: unknown, cookie?: string) {
    check(valid(auth))
    const fingerprint = digest(auth)
    const prior = seats.find(s => s.binding()?.auth === fingerprint)
    const seat = prior ?? available(code)
    check(seat)
    if (seat.cfg.actor) {
      check(actor === seat.cfg.actor)
      const current = authenticated(cookie)
      check(!current || current === seat)
      check(code === undefined || (typeof code === 'string' && match(seat.cfg.code, code)))
    }
    if (!prior) seat.db.prepare('UPDATE binding SET auth=? WHERE id=1 AND auth IS NULL').run(fingerprint)
    check(seat.binding()?.auth === fingerprint)
    return seat
  }
  function register(seat: typeof seats[number], pubkey: string, funding: string) {
    for (const other of seats) {
      if (other === seat) continue
      const existing = other.binding()
      check(existing && existing.pubkey !== pubkey && existing.funding !== funding)
    }
    seat.db.prepare('UPDATE binding SET pubkey=?,funding=? WHERE id=1 AND pubkey IS NULL').run(pubkey, funding)
    check(seat.binding()?.pubkey === pubkey && seat.binding()?.funding === funding)
  }
  return { seats, prefix, authenticated, available, signIn, register }
}
