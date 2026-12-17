import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { TLSSocket } from 'node:tls'
import { test } from 'node:test'
import type { LiveView } from '../apps/web/lib/live.ts'
import { readProfile } from '../apps/web/server/payments/config.ts'
import { deskOrigin } from '../apps/web/server/phone/desk.ts'
import { fixture, listen, origin, stop } from './judge-fixture.ts'

test('only canonical public HTTPS judge profiles with ten distinct prepared nodes and a bounded cap load', async t => {
  const { raw, p, save } = await fixture(t)
  const load = (patch: object) => readProfile(save('candidate.json', { ...raw, ...patch }))
  assert.deepEqual(p.judge, raw.judge)
  assert(!p.walletOrigin && !p.phoneOrigin && !p.device)
  for (const dailyGames of [1, 50]) assert.equal(load({ judge: { origin, dailyGames } }).pool, p.pool)
  assert.equal(load({ judge: { origin: `${origin}:8443`, dailyGames: 5 } }).judge?.origin, `${origin}:8443`)
  for (const dailyGames of [0, -1, 1.5, 51, '5', null, true, undefined])
    assert.throws(() => load({ judge: { origin, dailyGames } }))
  for (const bad of [null, '', 1, 'http://example.org', 'https://host', 'https://127.0.0.1', 'https://100.90.0.1',
    'https://8.8.8.8', 'https://[::1]', 'https://localhost', 'https://desk.localhost', 'https://judge.internal',
    'https://a.tailnet.ts.net', 'https://judge.local', 'https://judge..org', 'https://user@judge.example.org',
    `${origin}:0`, `${origin}/`, `${origin}/game`, `${origin}?key=1`, `${origin}#game`])
    assert.throws(() => load({ judge: { origin: bad, dailyGames: 2 } }))
  assert.equal(load({ practiceDigest: undefined }).pool, p.pool)
  const node = raw.nodes.P10
  for (const patch of [
    { judge: null }, { judge: false }, { judge: [] }, { judge: { ...raw.judge, other: true } },
    { practiceDigest: raw.codes.V }, { inventory: { ...raw.inventory, practice: false } },
    { device: true }, { operatorDesk: true }, { standing: {} }, { phoneOrigin: origin },
    { walletOrigin: 'http://127.0.0.1:8444' }, { exactEight: true }, { nodes: { ...raw.nodes, P10: undefined } },
    { nodes: { ...raw.nodes, P10: { ...node, device: true } } },
    { nodes: { ...raw.nodes, P10: { ...node, url: 'https://judge.example.org' } } },
    { nodes: { ...raw.nodes, P10: { ...node, url: raw.nodes.V.url } } },
  ]) assert.throws(() => load(patch))
  assert.throws(() => load({ judge: undefined }))
})

test('the judge listener pins a separate loopback port, public host, origin, direct source and existing login limits', async t => {
  const { p, https, certificate } = await fixture(t)
  const web = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, undefined)
    res.end('page')
  })
  const webPort = await listen(web)
  t.after(() => stop(web))
  const port = await https(webPort)
  const settings = { origin, bind: '127.0.0.1', webPort, listenPort: port }
  assert.equal(deskOrigin(p, settings).origin, origin)
  for (const patch of [{ bind: '100.64.0.1' }, { bind: '0.0.0.0' }, { bind: '::1' }, { origin: 'https://other.example.org' },
    { listenPort: undefined }, { listenPort: 0 }, { listenPort: 65536 }, { listenPort: webPort }, { listenPort: 8750 },
    { listenPort: 8751 }, { webPort: 0 }]) assert.throws(() => deskOrigin(p, { ...settings, ...patch }))
  const api = '/api/testnet'
  const host = new URL(origin).host
  const visit = (path: string, input?: object, headers: Record<string, string> = {}) =>
    new Promise<{ status?: number; location?: string; cookie?: string; view: LiveView & { error?: string } }>((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port, path, method: input ? 'POST' : 'GET', agent: false,
        servername: 'practice.internal', ca: certificate(),
        headers: { Host: host, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...(input && { origin }), ...headers },
      }, res => {
        let body = ''
        res.setEncoding('utf8').on('data', chunk => { body += chunk })
        res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location,
          cookie: res.headers['set-cookie']?.[0], view: body.startsWith('{') ? JSON.parse(body) : undefined }))
      })
      req.on('error', reject)
      req.end(input && JSON.stringify(input))
    })
  for (const ip of ['100.64.0.1', '::1', '127.0.0.2', '192.0.2.1']) {
    Object.defineProperty(TLSSocket.prototype, 'remoteAddress', { configurable: true, get: () => ip })
    try {
      assert.equal((await visit(api)).status, 403)
    } finally {
      Reflect.deleteProperty(TLSSocket.prototype, 'remoteAddress')
    }
  }
  for (const [key, value] of [['Host', '127.0.0.1'], ['Host', `${host}:${port}`], ['origin', 'https://other.example.org'],
    ['origin', 'null'], ['origin', ''], ['Forwarded', 'for=127.0.0.1'], ['X-Forwarded-Host', host],
    ['X-Forwarded-For', '127.0.0.1'], ['X-Forwarded-Proto', 'https'], ['X-Forwarded-Other', ''], ['Via', 'proxy']]) {
    for (const path of ['/', api, '/live']) assert.equal((await visit(path, undefined, { [key]: value })).status, 403)
  }
  assert.equal((await visit('/')).location, '/live')
  assert.equal((await visit('/live')).status, 200)
  assert.equal((await visit('/wallet')).status, 404)
  assert.equal((await visit('/api/games')).status, 404)
  assert.equal((await visit(api, undefined, { 'Sec-Fetch-Site': 'same-site' })).status, 403)
  assert.equal((await visit('/dashboard/testnet')).status, 404)
  assert.equal((await visit('/art/dawn.webp')).status, 200)
  const start = { action: 'start' }
  assert.equal((await visit(api, start, { origin: 'https://other.example.org' })).status, 403)
  assert.equal((await visit(api)).view.available, true)
  const response = await visit(api, start)
  assert.equal(response.status, 200)
  assert.match(response.cookie ?? '', /^__Host-quorate-live-.*Path=\/; Secure; HttpOnly; SameSite=Strict$/)
  assert(response.cookie && response.view.receipt)
  assert.equal((await visit(api, undefined, { Cookie: response.cookie })).view.receipt?.id, response.view.receipt.id)
  const other = await visit(api)
  assert(other.view.watching && !other.view.receipt)
  assert.equal((await visit(api, { action: 'switch', role: 'V' }, { Cookie: response.cookie })).status, 409)
  assert.equal((await visit(api, { action: 'login', code: 'judge code' })).status, 409)
  for (let i = 2; i < 12; i++) assert.match((await visit(api, start)).view.error ?? '', /game is running/)
  assert.match((await visit(api, start)).view.error ?? '', /Too many requests/)
})
