import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { stripTypeScriptTypes } from 'node:module'
import { connect, isIPv4 } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'
import { WebSocketServer } from 'ws'
import { localPeer } from '../fiber/channels.ts'
import { check, endpoint, type NodeConfig, record, testnetChain } from '../fiber/rpc.ts'
import { body, limitRequests } from '../phone/proxy.ts'
import { ownerOnly } from '../signer/config.ts'
import { digest, isPublicOrigin, unpack } from '../signer/request.ts'
import { bridge, gateway } from './bridge.ts'
import { pairingOpen, scopeFor, validPairingCode } from './records.ts'
import { watchPairing } from './renew.ts'
import { checkOpening } from './provision.ts'
import { readInvoice, payable } from '../fiber/invoice.ts'

type Config = {
  origin: string; bind: string; venue: NodeConfig; peerPort: number; gatewayPort: number
  token: string; code: string; cert: string; key: string; phoneOrigin?: string; pairUntil?: number
}
const sdkDigest = '2e2b6c319e24055aa73b46ea44bcf3ac2e4bdcf1aa5f487a60d017bb2f348421'
const file = (path: string) => readFileSync(new URL(path, import.meta.url))
const valid = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)

async function start(path: string) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  ownerOnly(path)
  const cfg: Config = JSON.parse(readFileSync(path, 'utf8'))
  const { origin, bind, token, venue, peerPort, gatewayPort } = cfg
  check(isPublicOrigin(origin) && valid(token) && /^[a-f0-9]{32}$/.test(cfg.code))
  check(isIPv4(bind) && /^100\.(?:6[4-9]|[789][0-9]|1[01][0-9]|12[0-7])\./.test(bind))
  ownerOnly(cfg.key)
  const { host, hostname, port } = new URL(origin)
  check(Number(port) > 0 && Number.isInteger(gatewayPort) && gatewayPort > 0 && gatewayPort <= 65535)
  if (cfg.phoneOrigin) check(isPublicOrigin(cfg.phoneOrigin) && new URL(cfg.phoneOrigin).hostname === hostname && cfg.phoneOrigin !== origin)
  const receiver = endpoint(venue)
  await receiver.verify()
  const peer = `/dns4/${hostname}/tcp/${port}/wss/p2p/${localPeer(venue.key, peerPort).split('/').at(-1)}`
  const sdk = readFileSync(new URL(import.meta.resolve('@nervosnetwork/fiber-js')))
  check(createHash('sha256').update(sdk).digest('hex') === sdkDigest)
  const compressed = gzipSync(sdk, { level: 5 })
  const assets = new Map<string, [string, Buffer | string]>([
    ['/', ['text/html', file('index.html')]], ['/style.css', ['text/css', file('style.css')]],
    ['/font.woff2', ['font/woff2', file('../../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-standard-normal.woff2')]],
    ['/inter.woff2', ['font/woff2', file('../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')]],
  ])
  for (const name of ['client', 'node', 'review', 'connection']) {
    assets.set(`/${name}.js`, ['text/javascript', stripTypeScriptTypes(file(`${name}.ts`).toString())])
  }
  const dbPath = `${path}.sqlite`
  // Never initialise missing records as evidence of an unused expired grant.
  const resumeOnly = process.env.QUORATE_RENEW_UNUSED_PAIRING === '1' && !pairingOpen(cfg)
  if (!resumeOnly) writeFileSync(dbPath, '', { flag: 'a', mode: 0o600 })
  ownerOnly(dbPath)
  const db = new DatabaseSync(dbPath)
  if (!resumeOnly) db.exec(`CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY, scope TEXT, auth TEXT, pubkey TEXT, funding TEXT);
    CREATE TABLE IF NOT EXISTS onboarding(id INTEGER PRIMARY KEY CHECK(id=1), funded INTEGER DEFAULT 0, invitation TEXT);
    INSERT OR IGNORE INTO onboarding(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS decisions(hash TEXT PRIMARY KEY, decision TEXT, game TEXT, amount TEXT, recorded INTEGER)`)
  const scope = scopeFor(cfg)
  if (!resumeOnly) db.prepare('INSERT OR IGNORE INTO binding(id,scope) VALUES(1,?)').run(scope)
  const binding = () => db.prepare('SELECT * FROM binding WHERE id=1').get()
  check(binding()?.scope === scope)
  const prefix = `__Host-device-${port}=`
  const authenticated = (cookie = '') => {
    const auth = cookie.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length)
    return valid(auth) && binding()?.auth === digest(auth)
  }
  const link = bridge()
  const limit = limitRequests()
  const tls = createServer({ key: readFileSync(cfg.key), cert: readFileSync(cfg.cert) }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; font-src 'self'; connect-src 'self' https://testnet.ckbapp.dev wss://${host} blob:`)
    try {
      check(req.headers.host === host && req.url)
      // Only the verified SDK can be cached. Never persist wallet responses in the HTTP cache.
      if (req.method === 'GET' && req.url === '/sdk.js') {
        const gzip = req.headers['accept-encoding']?.split(',').some(value => value.trim() === 'gzip')
        const tag = `"${sdkDigest}-${gzip ? 'gzip' : 'identity'}"`
        res.setHeader('Vary', 'Accept-Encoding')
        res.setHeader('Cache-Control', 'private, no-cache')
        res.setHeader('ETag', tag)
        if (req.headers['if-none-match'] === tag) return res.writeHead(304).end()
        if (gzip) res.setHeader('Content-Encoding', 'gzip')
        return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(gzip ? compressed : sdk)
      }
      const resource = assets.get(req.url)
      if (resource && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': resource[0] }).end(resource[1])
        return
      }
      check(req.method === 'POST')
      limit(req.socket.remoteAddress ?? '', 60)
      const input = record(JSON.parse(await body(req, origin, 65536)))
      const json = (value: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
      const available = () => binding()?.auth === null && validPairingCode(cfg, input.code)
      if (req.url === '/available') return json({ available: available() })
      if (req.url === '/session') {
        const { auth } = input
        check(valid(auth))
        if (!binding()?.auth) {
          check(available())
          db.prepare('UPDATE binding SET auth=? WHERE id=1 AND auth IS NULL').run(digest(auth))
        }
        check(binding()?.auth === digest(auth))
        stopRenewal()
        res.setHeader('Set-Cookie', `${prefix}${auth}; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=43200`)
        return json({ peer, venue: venue.key, chain: testnetChain, pinned: binding()?.pubkey, phoneOrigin: cfg.phoneOrigin })
      }
      check(authenticated(req.headers.cookie))
      if (req.url === '/opening') {
        check(typeof input.withdraw === 'boolean')
        return json({ clear: await checkOpening(path, input.id, input.withdraw) })
      }
      if (req.url === '/setup') {
        const row = db.prepare('SELECT funded,invitation FROM onboarding WHERE id=1').get()
        const id = row?.invitation
        const invite = cfg.phoneOrigin && typeof id === 'string' && /^[0-9a-f]{48}$/.test(id)
          ? `${cfg.phoneOrigin}/dashboard/testnet/${id}` : null
        return json({ funded: row?.funded === 1, invite })
      }
      if (req.url === '/identity') {
        const { pubkey, script } = input
        check(typeof pubkey === 'string' && /^0[23][a-f0-9]{64}$/.test(pubkey))
        const { peers } = record(await receiver.rpc('list_peers'))
        check(Array.isArray(peers) && peers.some(p => p.pubkey === pubkey))
        const lock = record(script)
        const expected = record((await receiver.identity()).default_funding_lock_script)
        check(lock.code_hash === expected.code_hash && lock.hash_type === expected.hash_type && lock.args !== expected.args &&
          typeof lock.args === 'string' && /^0x[a-f0-9]{40}$/.test(lock.args))
        const funding = JSON.stringify({ code_hash: lock.code_hash, hash_type: lock.hash_type, args: lock.args })
        db.prepare('UPDATE binding SET pubkey=?,funding=? WHERE id=1 AND pubkey IS NULL').run(pubkey, funding)
        check(binding()?.pubkey === pubkey && binding()?.funding === funding)
        return json({ connected: true })
      }
      const { request, transfer, cutoff } = unpack(origin, token, input.link, venue.key)
      const saved = db.prepare('SELECT decision FROM decisions WHERE hash=?').get(request.hash)
      if (saved) return json({ ...saved, game: request.game })
      check(binding()?.pubkey && cutoff > Date.now())
      if (req.url === '/review' || input.decision === 'approved') {
        const offered = await readInvoice({ sender: receiver, receiver, venuePays: false }, transfer)
        check(payable(offered) === request.invoice)
      }
      // A slow invoice read can cross the approval deadline.
      const recorded = Date.now()
      check(recorded < cutoff)
      if (req.url === '/review') return json({ request })
      check(req.url === '/decision' && (input.decision === 'approved' || input.decision === 'refused'))
      db.prepare('INSERT INTO decisions VALUES(?,?,?,?,?)').run(request.hash, input.decision, request.game, request.amount, recorded)
      json({ recorded: true })
    } catch {
      res.writeHead(403).end()
    }
  })
  const control = new WebSocketServer({ noServer: true, maxPayload: 1048576 })
  tls.on('upgrade', (req, socket, head) => {
    if (req.headers.origin !== origin || req.headers.host !== host || !authenticated(req.headers.cookie)) return socket.destroy()
    if (req.url === '/control') return control.handleUpgrade(req, socket, head, ws => link.connect(ws))
    if (req.url !== '/' || req.headers.upgrade?.toLowerCase() !== 'websocket') return socket.destroy()
    const upstream = connect(peerPort, '127.0.0.1')
    socket.on('error', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
    const headers = ['Host', 'Upgrade', 'Connection', 'Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Protocol']
    const list = headers.filter(k => req.headers[k.toLowerCase()]).map(k => `${k}: ${req.headers[k.toLowerCase()]}`)
    upstream.write(['GET / HTTP/1.1', ...list, '', ''].join('\r\n'))
    if (head.length) upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  const local = gateway(link, db, token).listen(gatewayPort, '127.0.0.1')
  await once(local, 'listening')
  let stopRenewal: () => void
  try {
    stopRenewal = watchPairing(path, cfg, db, local)
    tls.listen(Number(port), bind)
    await once(tls, 'listening')
    process.stdout.write('Private browser wallet ready.\n')
  } catch (error) {
    local.close()
    db.close()
    throw error
  }
}

start(process.argv[2]).catch(() => { process.stderr.write('Check browser wallet settings.\n'); process.exitCode = 1 })
