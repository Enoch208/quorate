import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH, randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join as pathJoin } from 'node:path'
import { test } from 'node:test'
import { publicTeamOrigin } from '../apps/web/lib/team-origin.ts'
import type { TestnetView } from '../apps/web/lib/testnet.ts'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { players, readProfile } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { access, playerInviteCode } from '../apps/web/server/phone/access.ts'
import { startDesk } from '../apps/web/server/phone/desk.ts'
import { phoneOrigins, startPhone } from '../apps/web/server/phone/index.ts'
import { publicProfiles } from '../apps/web/server/phone/team.ts'
import { unpack } from '../apps/web/server/signer/request.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function port() {
  const server = createServer()
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>(done => server.close(() => done()))
  return address.port
}

type Result = { status?: number; cookie: string; view: TestnetView & { seat?: string; code?: string } }

function client(port: number, origin: string) {
  return (path: string, input?: object, cookie = '', actor = '') => new Promise<Result>((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method: input ? 'POST' : 'GET', rejectUnauthorized: false,
      headers: { host: new URL(origin).host, origin, cookie, 'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json', 'X-Quorate-Actor': actor },
    }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] ?? '',
        view: body ? JSON.parse(body) : {} }))
    })
    req.on('error', reject)
    req.end(input && JSON.stringify(input))
  })
}

test('two live invitation profiles keep staff, managed and ten signing seats separate over HTTPS', async t => {
  const dir = mkdtempSync(pathJoin(realpathSync(tmpdir()), 'ten-seats-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = (name: string, data: object) => {
    const path = pathJoin(dir, name)
    writeFileSync(path, JSON.stringify(data), { mode: 0o600 })
    return path
  }
  const { codes, key, slot } = profile()
  const peer = (port: number) => ({
    url: `http://127.0.0.1:${port}`, key: createECDH('secp256k1').generateKeys('hex', 'compressed'),
    token: randomBytes(32).toString('hex'),
  })
  const settings = {
    chain: testnetChain, database: 'postgres:///postgres', key: key.toString('hex'), codes,
    nodes: Object.fromEntries(Object.keys(codes).map((actor, i) => [actor, peer(9300 + i)])),
    device: true, operatorDesk: true, phoneOrigin: 'https://127.0.0.1:8443',
  }
  const walletOrigin = 'https://wallet.example.invalid'
  const modern = save('modern', { ...settings, independent: true, walletOrigin, verificationPeer: peer(9400) })
  const legacy = save('legacy', { ...settings, walletOrigin: 'https://127.0.0.1:8444' })
  const p = readProfile(modern)
  const other = readProfile(legacy)
  assert.equal(publicProfiles([p, other], publicTeamOrigin), publicTeamOrigin)
  assert.throws(() => publicProfiles([other, { ...p, database: 'other' }], publicTeamOrigin))
  assert.throws(() => publicProfiles([p, p], publicTeamOrigin))
  assert.throws(() => phoneOrigins([p], 5240))
  assert.throws(() => phoneOrigins([p], 5240, undefined, 'https://127.0.0.1:8447'))
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true),(${other.pool},now(),true)`
  const certificate = pathJoin(dir, 'cert.pem')
  const tlsKey = pathJoin(dir, 'key.pem')
  execFileSync('openssl', ['req', '-x509', '-nodes', '-days', '1', '-newkey', 'rsa:2048',
    '-keyout', tlsKey, '-out', certificate, '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  process.env.QUORATE_ENABLE_TESTNET = '1'
  const tls = { key: tlsKey, certificate, bind: '127.0.0.1', publicTeamOrigin, webPort: 5240 }
  const deskPort = await port()
  const origin = `https://127.0.0.1:${deskPort}`
  const staff = await startDesk(save('staff', { ...tls, origin, profile: modern }))
  t.after(staff.stop)
  const listenPort = await port()
  const team = await startPhone(save('team', { ...tls, listenPort, profiles: [legacy, modern] }))
  t.after(team.stop)
  const desk = client(deskPort, origin)
  const phone = client(listenPort, publicTeamOrigin)
  const deskPath = '/api/testnet'
  const login = (code: string) => ({ action: 'login', code })
  const venue = (await desk(deskPath, login('code-V'))).cookie
  const captain = (await desk(deskPath, login('code-P01'))).cookie
  assert(venue && captain)
  assert.equal((await desk(deskPath, login('code-P02'))).status, 409)
  const offer = { action: 'offer' as const, venue: slot.venue, resource: 'Local testing', timeZone: 'UTC',
    deadline: slot.deadline, startsAt: slot.startsAt, endsAt: new Date(Date.parse(slot.startsAt) + 3600_000).toISOString() }
  const { offer: proposed } = (await desk(deskPath, offer, venue, 'V')).view
  const { game } = (await desk(deskPath, { action: 'publish', offer: proposed }, captain, 'P01')).view
  assert(game)
  const { id, version } = game
  const api = `/api/team?id=${id}`
  const issue = `/api/player-code?id=${id}`
  assert.equal((await phone(api, login(playerInviteCode(p, id, 'P10')))).status, 409)
  assert.equal((await desk(issue, { seat: 'P10' }, venue, 'V')).status, 403)
  const granted = await desk(deskPath, { action: 'grant', id, version, attested: true, calendarReference: 'TEST-1' }, venue, 'V')
  assert.equal(granted.view.independent, true)
  assert.equal(granted.view.teamOrigin, publicTeamOrigin)
  assert.equal(granted.view.phoneOrigin, undefined)
  assert.equal((await desk(issue, { seat: 'P01' }, captain, 'V')).status, 403)
  assert.equal((await desk(issue, { seat: 'P11' }, venue, 'V')).status, 409)
  assert.equal((await phone(issue, { seat: 'P01' }, venue, 'V')).status, 404)
  for (const code of ['code-P01', 'code-P10', 'code-V', playerInviteCode(other, id, 'P01')])
    assert.equal((await phone(api, login(code))).status, 409)
  const join = { action: 'join', id, version: granted.view.game?.version, limit: '7.20' }
  assert.equal((await desk(deskPath, join, captain, 'P01')).status, 409)
  const sessions = new Map<string, string>()
  for (const actor of players) {
    const { view: { code } } = await desk(issue, { seat: actor }, venue, 'V')
    assert(code && code === playerInviteCode(p, id, actor))
    const { cookie, view } = await phone(api, login(code))
    assert(cookie && view.game)
    assert.equal(view.actor, actor)
    assert.equal(view.phoneWalletOrigin, walletOrigin)
    assert.equal(view.wallet, 'interactive')
    assert.equal(view.device, true)
    assert.equal(view.independent, true)
    assert.equal(view.game.captain, false)
    assert.equal(view.game.canClose, false)
    assert.equal(view.game.inventory?.calendarReference, undefined)
    assert.equal(view.game.limit, null)
    assert.equal(view.phoneOrigin, undefined)
    assert.deepEqual(view.games, [])
    assert.equal((await phone(api, { action: 'cancel', id, version }, cookie, actor)).status, 409)
    assert.equal((await phone(api, join, cookie, actor === 'P01' ? 'P10' : 'P01')).status, 409)
    const result = await phone(api, { ...join, version: view.game.version }, cookie, actor)
    assert.equal(result.view.game?.limit, '7.20')
    sessions.set(actor, cookie)
  }
  assert.equal(new Set(sessions.values()).size, 10)
  await assert.rejects(access(db, [p], id, '', login('code-P10')))
  const simulated = wallets()
  const simulatedPort = { ...simulated.port, offer: async () => 'fibt7200000001test' }
  for (const _ of players) assert(await tick(db, p, simulatedPort, id))
  assert.equal(simulated.calls.size, 0)
  const hashes = new Set<string>()
  for (const [actor, cookie] of sessions) {
    const { view } = await phone(api, undefined, cookie)
    const url = view.game?.walletRequest?.url
    assert(url && new URL(url).origin === walletOrigin)
    const token = p.nodes[actor].token
    assert(token)
    const fragment = new URL(url).hash.slice(1)
    const { request } = unpack(walletOrigin, token, fragment, p.nodes.V.key, actor)
    assert.equal(request.actor, actor)
    assert.equal(request.game, id)
    hashes.add(request.hash)
    assert.throws(() => unpack(walletOrigin, token, fragment, p.nodes.V.key, actor === 'P10' ? 'P09' : 'P10'))
  }
  assert.equal(hashes.size, 10)
  assert.equal((await load(db, p, id))[0].attempts.length, 10)
  const { view } = await desk(`${deskPath}?id=${id}`, undefined, captain)
  assert.equal(view.game?.canClose, true)
  assert.equal(view.game?.walletRequest, undefined)
  assert.equal(view.game?.canLeave, false)
  assert.equal(view.game?.limit, null)
  assert.deepEqual(view.game?.proofs, [])
  const { offer: old } = await service(db, other, 'V', null, { ...offer, resource: 'Existing field' })
  assert(old)
  const prior = (await service(db, other, 'P01', null, { action: 'publish', offer: old })).game
  assert(prior)
  await service(db, other, 'V', prior.id, { action: 'grant', version: prior.version, id: prior.id, attested: true, calendarReference: 'TEST-2' })
  const previous = `/api/team?id=${prior.id}`
  assert.equal((await phone(previous, undefined, sessions.get('P10'))).view.actor, null)
  const managed = await phone(previous, login(playerInviteCode(other, prior.id, 'P01')))
  assert.equal(managed.view.wallet, 'prepared')
  assert.equal(managed.view.phoneWalletOrigin, undefined)
})
