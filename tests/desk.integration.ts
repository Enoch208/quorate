import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH, randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { TestnetView } from '../apps/web/lib/testnet.ts'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { digest, login, readProfile } from '../apps/web/server/payments/config.ts'
import { load } from '../apps/web/server/payments/store.ts'
import { playerInviteCode } from '../apps/web/server/phone/team.ts'
import { deskOrigin, startDesk } from '../apps/web/server/phone/desk.ts'
import { deskAccess, deskCommand } from '../apps/web/server/phone/desk-access.ts'
import { db } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

const host = 'https://test.tailnet.invalid'
const origin = `${host}:8445`
const operator = () => ({
  ...profile(), slot: null, operatorDesk: true, phoneOrigin: `${host}:8443`, walletOrigin: `${host}:8444`,
})

test('a desk needs a private address, a distinct HTTPS origin and an exact booking command', () => {
  const p = operator()
  const settings = { origin, webPort: 5267, bind: '100.100.100.100' }
  assert.equal(deskOrigin(p, settings).origin, origin)
  for (const patch of [{ origin: p.phoneOrigin }, { origin: p.walletOrigin }, { origin: 'http://example.invalid:8450' },
    { origin: 'https://other.invalid:8450' }, { origin: `${origin}/api` }, { origin: `${host}:5267` },
    { bind: '0.0.0.0' }, { bind: '100.128.0.1' }, { webPort: -1 }])
    assert.throws(() => deskOrigin(p, { ...settings, ...patch }))
  assert.throws(() => deskOrigin({ ...p, phoneOrigin: undefined }, settings))
  const id = randomBytes(24).toString('hex')
  for (const data of [null, { action: 'create' }, { action: 'send' }, { action: 'login', role: 'V', code: 'bad' },
    { action: 'switch', role: 'P10' }, { action: 'confirm', id, version: 1, actor: 'V' },
    { action: 'join', limit: '7.20', version: 1, id: randomBytes(24).toString('hex') }])
    assert.throws(() => deskCommand(data, id), Problem)
})

test('venue desk separates staff, captain and participant access and excludes the signing wallet', async () => {
  const p = operator()
  const api = deskAccess(db, p, origin)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const enter = (role: string) => api(null, '', { action: 'login', code: `code-${role}` })
  await assert.rejects(enter('P10'), Problem)
  const staff = (await enter('V')).setCookie
  const captain = (await enter('P01')).setCookie
  const player = (await enter('P02')).setCookie
  assert(staff && captain && player)
  assert.equal((await api(null, login(p, 'code-V') ?? '')).view.actor, null)
  assert.equal((await deskAccess(db, p, origin)(null, staff)).view.actor, null)
  await assert.rejects(api(null, captain, { action: 'switch', role: 'V' }, 'P01'), Problem)
  const { venue, deadline, startsAt } = profile().slot
  const proposal = { action: 'offer', venue, resource: 'Offline TLS', timeZone: 'UTC', deadline, startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString() }
  await assert.rejects(api(null, captain, proposal, 'P01'), Problem)
  await assert.rejects(api(null, staff, proposal, 'P01'), Problem)
  const { offer } = (await api(null, staff, proposal, 'V')).view
  assert(offer)
  const result = await api(null, captain, { action: 'publish', offer }, 'P01')
  const game = result.view.game
  assert(game)
  const id = game.id
  const grant = { action: 'grant', id, version: game.version, calendarReference: 'TLS-hold', attested: true }
  await assert.rejects(api(null, captain, grant, 'P01'), Problem)
  const granted = (await api(null, staff, grant, 'V')).view.game
  assert(granted)
  const joined = (await api(null, player, { action: 'join', id, version: granted.version, limit: '7.20' }, 'P02')).view
  assert.equal(joined.game?.limit, '7.20')
  assert.equal(joined.game?.inventory?.calendarReference, undefined)
  assert.equal(joined.practiceDesk, undefined)
  await api(null, staff, { action: 'logout' })
  assert.equal((await api(id, staff)).view.actor, null)
})

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return address.port
}

async function fixtureDesk(t: TestContext, webPort: number, operatorDesk = false) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'desk-'))
  t.after(() => rmSync(folder, { force: true, recursive: true }))
  const path = (name: string) => join(folder, name)
  const save = (name: string, data: object) => writeFileSync(path(name), JSON.stringify(data), { mode: 0o600 })
  const spare = createServer()
  const port = await listen(spare)
  await new Promise<void>(resolve => spare.close(() => resolve()))
  const origin = `https://127.0.0.1:${port}`
  const fixture = profile()
  const nodes = Object.fromEntries(Object.keys(fixture.nodes).map((id, i) =>
    [id, { key: createECDH('secp256k1').generateKeys('hex', 'compressed'), url: `http://127.0.0.1:${9000 + i}`,
      token: randomBytes(32).toString('hex') }]))
  const { slot } = fixture
  save('profile', {
    chain: testnetChain, key: fixture.key.toString('hex'), database: 'postgres:///postgres',
    codes: fixture.codes, nodes, device: true,
    phoneOrigin: 'https://127.0.0.1:8443', walletOrigin: 'https://127.0.0.1:8444',
    ...(operatorDesk ? { operatorDesk } : {
      slot, practiceDigest: digest('practice'), inventory: {
        mode: 'operator', practice: true, resource: fixture.pool, timeZone: 'UTC',
        endsAt: new Date(Date.parse(slot.startsAt) + 3_600_000).toISOString(),
      },
    }),
  })
  const p = readProfile(path('profile'))
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const key = path('key.pem')
  const certificate = path('cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', certificate, '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  const teamOrigin = operatorDesk ? 'https://127.0.0.1:8453' : undefined
  save('settings', { bind: '127.0.0.1', profile: path('profile'), key, certificate, webPort, origin, teamOrigin })
  delete process.env.QUORATE_STANDING_NODE
  delete process.env.QUORATE_ENABLE_TESTNET
  await assert.rejects(startDesk(path('settings')))
  process.env.QUORATE_ENABLE_TESTNET = '1'
  const server = await startDesk(path('settings'))
  t.after(server.stop)
  return { p, origin, teamOrigin }
}

test('private HTTPS practice desk publishes, rotates roles, grants the slot and prepares just nine wallets', async t => {
  const seen: string[] = []
  const web = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, undefined)
    seen.push(req.url ?? '')
    res.end('page')
  })
  const webPort = await listen(web)
  t.after(() => new Promise<void>(resolve => web.close(() => resolve())))
  const { p, origin } = await fixtureDesk(t, webPort)
  let cookie = ''
  const api = '/api/testnet'
  const get = (url = api, input?: object, headers: Record<string, string> = {}) =>
    new Promise<{ status: number | undefined; view: TestnetView; issued?: string }>((resolve, reject) => {
      const req = request(origin + url, {
        method: input ? 'POST' : 'GET', rejectUnauthorized: false,
        headers: { origin, cookie, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...headers },
      }, res => {
        let body = ''
        res.setEncoding('utf8').on('data', chunk => { body += chunk })
        res.on('end', () => {
          const issued = res.headers['set-cookie']?.[0]
          if (issued) cookie = issued.split(';')[0]
          resolve({ status: res.statusCode, issued, view: body.startsWith('{') ? JSON.parse(body) : undefined })
        })
      })
      req.on('error', reject)
      req.end(input && JSON.stringify(input))
    })
  const submit = async (input: object, actor?: string) => {
    const r = await get(api, input, actor ? { 'X-Quorate-Actor': actor } : {})
    assert.equal(r.status, 200)
    return r
  }
  assert.equal((await get(api, undefined, { 'X-Forwarded-For': '127.0.0.1' })).status, 403)
  assert.equal((await get(api, undefined, { Host: 'other.invalid' })).status, 403)
  assert.equal((await get(api, undefined, { 'Sec-Fetch-Site': 'same-site' })).status, 403)
  assert(p.phoneOrigin)
  assert.equal((await get(api, { action: 'login', code: 'practice' }, { origin: p.phoneOrigin })).status, 403)
  assert.equal((await get(api, { action: 'login', code: 'code-P10' })).status, 409)
  const signed = await submit({ action: 'login', code: 'practice' })
  assert.match(signed.issued ?? '', /Secure; HttpOnly; SameSite=Strict/)
  assert.equal(signed.view.practiceDesk, true)
  assert(signed.view.offer)
  const published = await submit({ action: 'publish', offer: signed.view.offer }, 'P01')
  const game = published.view.game
  assert(game)
  const previous = cookie
  const change = () => get(api, { action: 'switch', role: 'V' }, { 'X-Quorate-Actor': 'P01', Cookie: previous })
  const racing = await Promise.all([change(), change()])
  assert.deepEqual(racing.map(r => r.status).sort(), [200, 409])
  assert.notEqual(previous, cookie)
  assert.equal((await get(api, undefined, { Cookie: previous })).view.actor, null)
  const grant = { action: 'grant', id: game.id, version: game.version, attested: true, calendarReference: 'local-practice' }
  assert.equal((await get(api, grant, { 'X-Quorate-Actor': 'P01' })).status, 409)
  await submit(grant, 'V')
  await submit({ action: 'switch', role: 'P01' }, 'V')
  const next = (await get(`${api}?id=${game.id}`)).view.game
  assert(next?.practiceLineup)
  await submit({ action: 'practiceLineup', game: game.id, version: next.version,
    approval: next.practiceLineup.approval, accepted: true }, 'P01')
  const [saved] = await load(db, p)
  assert.equal(saved.engine.players.length, 9)
  assert(!saved.engine.players.some(player => player.id === 'P10'))
  for (const url of ['/api/testnet?role=V', '/api/games', '/pair', '/review', '/wallet', '/_next/image?url=http://localhost'])
    assert.equal((await get(url)).status, 404)
  for (const url of ['/dashboard/testnet', `/dashboard/testnet/${game.id}`, '/_next/static/chunks/app.js'])
    assert.equal((await get(url, undefined, { Authorization: 'fake' })).status, 200)
  assert.equal(seen.length, 3)
})

// Point this optional check at the production build on loopback. Both HTTPS
// origins have disposable profiles, a temporary database and no payment worker.
if (process.env.QUORATE_TEST_WEB_PORT) {
  const { chromium, webkit } = await import('@playwright/test')
  for (const target of [chromium, webkit]) test(`two private desks share a loopback build in ${target.name()}`, async t => {
    const port = Number(process.env.QUORATE_TEST_WEB_PORT)
    const browser = await target.launch()
    t.after(() => browser.close())
    const practice = await fixtureDesk(t, port)
    const venue = await fixtureDesk(t, port, true)
    const context = await browser.newContext({
      viewport: target === chromium ? { width: 375, height: 812 } : { width: 390, height: 844 },
      ignoreHTTPSErrors: true, reducedMotion: 'reduce', timezoneId: 'UTC',
    })
    context.setDefaultTimeout(7000)
    const page = await context.newPage()
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const enter = async (code: string) => {
      await page.getByLabel('Access code').fill(code)
      await click('Connect profile')
    }
    const switchRole = async (value: string) => {
      await page.getByLabel('Practice role').selectOption(value)
      await click('Switch role')
    }
    await page.goto(practice.origin)
    await enter('practice')
    await click('Publish testnet invitation')
    await page.waitForURL(/\/dashboard\/testnet\/[a-f0-9]{48}$/)
    const invitation = page.url()
    await switchRole('V')
    await page.getByLabel('Calendar reference').fill('practice-only')
    await page.locator('[name=attested]').check()
    await click('Grant exclusive slot')
    await page.getByLabel('Calendar reference').waitFor({ state: 'detached' })
    await switchRole('P01')
    await page.getByRole('button', { name: 'Review nine practice players' }).waitFor()
    await page.goto(venue.origin)
    await enter('code-V')
    await page.getByLabel('Venue name').fill('Offline desk')
    await page.locator('input[name=resource]').fill(`Offline ${target.name()}`)
    await click('Offer slot')
    await page.getByRole('heading', { name: 'Slot offered' }).waitFor()
    assert.equal(await page.getByLabel('Practice role').count(), 0)
    await click('Disconnect')
    await enter('code-P01')
    await click('Publish testnet invitation')
    await page.waitForURL(/\/dashboard\/testnet\/[a-f0-9]{48}$/)
    assert.notEqual(page.url(), invitation)
    const id = page.url().split('/').at(-1)
    assert(id)
    await click('Disconnect')
    await enter('code-V')
    await page.getByLabel('Calendar reference').fill('operator-test')
    await page.locator('[name=attested]').check()
    await click('Grant exclusive slot')
    await page.getByLabel('Team invitation link').waitFor()
    assert.equal(await page.getByLabel('Team invitation link').inputValue(), `${venue.teamOrigin}/dashboard/testnet/${id}`)
    await page.getByRole('combobox', { name: 'Player', exact: true }).selectOption('P03')
    await click('Show P03 code')
    assert.equal(await page.getByLabel('Private code for P03').inputValue(), playerInviteCode(venue.p, id, 'P03'))
    await click('Hide code')
    assert.equal(await page.getByLabel('Private code for P03').count(), 0)
    await page.goto(invitation)
    await page.getByRole('button', { name: 'Review nine practice players' }).waitFor()
  })
}

test('only the signed-in venue may retrieve a single game-specific player code after granting the slot', async t => {
  const { p, origin, teamOrigin } = await fixtureDesk(t, 5267, true)
  const api = '/api/testnet'
  const send = (url: string, data?: object, cookie = '', actor = 'V') =>
    new Promise<{ status?: number; cookie: string; view: TestnetView & { code?: string; seat?: string } }>((resolve, reject) => {
      const req = request(origin + url, {
        method: data ? 'POST' : 'GET', rejectUnauthorized: false,
        headers: { origin, cookie, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', 'X-Quorate-Actor': actor },
      }, res => {
        let body = ''
        res.setEncoding('utf8').on('data', chunk => { body += chunk })
        res.on('end', () => {
          assert.match(res.headers['cache-control'] ?? '', /no-store/)
          resolve({ status: res.statusCode, cookie: res.headers['set-cookie']?.[0].split(';')[0] ?? '',
            view: body ? JSON.parse(body) : {} })
        })
      })
      req.on('error', reject)
      req.end(data && JSON.stringify(data))
    })
  const { cookie: venue } = await send(api, { action: 'login', code: 'code-V' })
  const { cookie: captain } = await send(api, { action: 'login', code: 'code-P01' })
  assert(venue && captain)
  const { deadline, startsAt } = profile().slot
  const { view: slot } = await send(api, {
    action: 'offer', venue: 'Local trial', resource: p.pool, timeZone: 'UTC', deadline, startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  }, venue)
  const { view: created } = await send(api, { action: 'publish', offer: slot.offer }, captain, 'P01')
  assert(created.game)
  const { id, version } = created.game
  const path = `/api/player-code?id=${id}`
  const input = { seat: 'P01' }
  assert.equal((await send(path, input, venue)).status, 403)
  const { view } = await send(api, { action: 'grant', id, version, calendarReference: 'local-reference', attested: true }, venue)
  assert.equal(view.teamOrigin, teamOrigin)
  assert.equal((await send(`${api}?id=${id}`, undefined, captain)).view.teamOrigin, undefined)
  for (const cookie of ['', captain]) assert.equal((await send(path, input, cookie)).status, 403)
  assert.equal((await send(path, input, venue, 'P01')).status, 403)
  assert.equal((await send(path, undefined, venue)).status, 404)
  for (const seat of ['V', 'P10', 'P11', 'p01', null]) assert.equal((await send(path, { seat }, venue)).status, 409)
  const personal = await send(path, input, venue)
  assert.equal(personal.status, 200)
  assert.deepEqual(personal.view, { ...input, code: playerInviteCode(p, id, 'P01') })
  assert(!JSON.stringify(view).includes(personal.view.code ?? ''))
  await send(api, { action: 'logout' }, venue)
  assert.equal((await send(path, input, venue)).status, 403)
})
