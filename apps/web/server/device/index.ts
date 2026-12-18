import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { stripTypeScriptTypes } from 'node:module'
import { connect } from 'node:net'
import { gzipSync } from 'node:zlib'
import { WebSocketServer } from 'ws'
import { localPeer } from '../fiber/channels.ts'
import { check, endpoint, record, testnetChain } from '../fiber/rpc.ts'
import { body, limitRequests } from '../phone/proxy.ts'
import { unpack } from '../signer/request.ts'
import { registry, settings } from './seats.ts'
import { walletDestinations } from './records.ts'
import { watchPairing } from './renew.ts'
import { checkOpening } from './provision.ts'
import { readInvoice, payable } from '../fiber/invoice.ts'

const sdkDigest = '2e2b6c319e24055aa73b46ea44bcf3ac2e4bdcf1aa5f487a60d017bb2f348421'
const file = (path: string) => readFileSync(new URL(path, import.meta.url))

const actions = new Set(['/available', '/session', '/opening', '/setup', '/identity', '/review', '/decision'])
async function start(args: string[]) {
  check(process.env.QUORATE_ENABLE_TESTNET === '1')
  const configs = settings(args)
  const shared = configs[0].cfg
  const { origin, bind, venue, peerPort, listenPort } = shared
  const { host, hostname, port } = new URL(origin)
  const { seats, prefix, authenticated, available, signIn, register } = registry(configs)
  const receiver = endpoint(venue)
  await receiver.verify()
  const peer = `/dns4/${hostname}/tcp/${port || 443}/wss/p2p/${localPeer(venue.key, peerPort).split('/').at(-1)}`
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
  const stops = new Map<typeof seats[number], () => void>()
  const limit = limitRequests()
  const tls = createServer({ key: readFileSync(shared.key), cert: readFileSync(shared.cert) }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; font-src 'self'; connect-src 'self' https://testnet.ckbapp.dev wss://${host} blob:`)
    try {
      check(req.headers.host === host && req.url)
      if (req.method === 'GET' && req.url === '/sdk.js') {
        if (shared.actor) {
          const seat = authenticated(req.headers.cookie, true)
          check(seat)
          limit(`sdk/${seat.cfg.actor}`, 6)
        }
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
      check(req.method === 'POST' && actions.has(req.url))
      const active = authenticated(req.headers.cookie)
      if (!active) check(req.url === '/session' || req.url === '/available')
      limit(active?.cfg.actor ?? req.socket.remoteAddress ?? '', shared.actor ? 120 : 60)
      const input = record(JSON.parse(await body(req, origin, 65536)))
      const json = (value: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
      const cookie = (value: string, age: number) => res.setHeader('Set-Cookie',
        `${prefix}${value}; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=${age}`)
      if (req.url === '/available') {
        const seat = available(input.code)
        if (shared.actor && active) return json({ available: false })
        if (seat?.cfg.actor) cookie(seat.bootstrap(), 120)
        return json({ available: Boolean(seat), actor: seat?.cfg.actor })
      }
      if (req.url === '/session') {
        const { auth } = input
        check(typeof auth === 'string')
        const seat = signIn(auth, input.code, input.actor, req.headers.cookie)
        stops.get(seat)?.()
        cookie(seat.issue(auth), 43200)
        return json({ peer, venue: venue.key, chain: testnetChain, pinned: seat.binding()?.pubkey,
          phoneOrigin: seat.cfg.phoneOrigin, actor: seat.cfg.actor })
      }
      check(active && active === authenticated(req.headers.cookie))
      const { path, cfg, binding, db } = active
      if (req.url === '/opening') {
        check(typeof input.withdraw === 'boolean')
        return json({ clear: await checkOpening(path, input.id, input.withdraw) })
      }
      if (req.url === '/setup') return json(walletDestinations(db, cfg.phoneOrigin))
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
        check(pubkey !== venue.key && active === authenticated(req.headers.cookie))
        register(active, pubkey, funding)
        return json({ connected: true })
      }
      const { request, transfer, cutoff } = unpack(origin, cfg.token, input.link, venue.key, cfg.actor)
      if (cfg.actor) check(request.slot.inventory?.practice === false)
      const saved = db.prepare('SELECT decision FROM decisions WHERE hash=?').get(request.hash)
      if (saved) return json({ ...saved, game: request.game })
      check(binding()?.pubkey && cutoff > Date.now())
      if (req.url === '/review' || input.decision === 'approved') {
        const offered = await readInvoice({ sender: receiver, receiver, venuePays: false }, transfer)
        check(payable(offered) === request.invoice)
      }
      const recorded = Date.now()
      check(recorded < cutoff && active === authenticated(req.headers.cookie))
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
    const seat = authenticated(req.headers.cookie)
    if (!seat || req.headers.origin !== origin || req.headers.host !== host || req.method !== 'GET') return socket.destroy()
    try {
      limit(`upgrade/${seat.cfg.actor ?? 'legacy'}`, 60)
    } catch { return socket.destroy() }
    if (req.url === '/control') return control.handleUpgrade(req, socket, head, ws => seat.link.connect(ws))
    if (req.url !== '/' || req.headers.upgrade?.toLowerCase() !== 'websocket') return socket.destroy()
    if (seat.cfg.actor && seat.tunnels.size >= 3) return socket.destroy()
    const upstream = connect(peerPort, '127.0.0.1')
    seat.tunnels.add(upstream)
    socket.on('close', () => upstream.destroy())
    upstream.on('close', () => {
      seat.tunnels.delete(upstream)
      socket.destroy()
    })
    socket.on('error', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
    const headers = ['Host', 'Upgrade', 'Connection', 'Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Protocol']
    const list = headers.filter(k => req.headers[k.toLowerCase()]).map(k => `${k}: ${req.headers[k.toLowerCase()]}`)
    upstream.write(['GET / HTTP/1.1', ...list, '', ''].join('\r\n'))
    if (head.length) upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  try {
    for (const seat of seats) {
      const { local, path, cfg, db } = seat
      local.listen(cfg.gatewayPort, '127.0.0.1')
      await once(local, 'listening')
      stops.set(seat, watchPairing(path, cfg, db, local))
    }
    tls.listen(listenPort ?? Number(port), bind)
    await once(tls, 'listening')
    process.stdout.write(shared.actor ? 'Independent browser wallets ready.\n' : 'Private browser wallet ready.\n')
  } catch (error) {
    for (const { local, db } of seats) {
      local.close()
      db.close()
    }
    throw error
  }
}

start(process.argv.slice(2)).catch(() => { process.stderr.write('Check browser wallet settings.\n'); process.exitCode = 1 })
