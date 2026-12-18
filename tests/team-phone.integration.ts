import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH, randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { TestnetView } from '../apps/web/lib/testnet.ts'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { readProfile } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { deviceCookieName, playerInviteCode, teamCookieName } from '../apps/web/server/phone/access.ts'
import { startPhone } from '../apps/web/server/phone/index.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function setup(t: TestContext, webPort: number) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'team-phone-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = (name: string, settings: object) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(settings), { mode: 0o600 })
    return path
  }
  const spare = createServer()
  await new Promise<void>(resolve => spare.listen(0, '127.0.0.1', resolve))
  const address = spare.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>(resolve => spare.close(() => resolve()))
  const teamOrigin = `https://127.0.0.1:${address.port}`
  const { codes, key, slot } = profile()
  const nodes = Object.fromEntries(Object.keys(codes).map((actor, n) => [actor, {
    url: `http://127.0.0.1:${9300 + n}`, key: createECDH('secp256k1').generateKeys('hex', 'compressed'),
    token: randomBytes(32).toString('hex'),
  }]))
  const file = save('profile', {
    chain: testnetChain, database: 'postgres:///postgres', key: key.toString('hex'), nodes, codes,
    operatorDesk: true, device: true, phoneOrigin: 'https://127.0.0.1:8443', walletOrigin: 'https://127.0.0.1:8444',
  })
  const p = readProfile(file)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { offer } = await service(db, p, 'V', null, {
    action: 'offer', venue: slot.venue, resource: p.pool, timeZone: 'UTC', deadline: slot.deadline,
    startsAt: slot.startsAt, endsAt: new Date(Date.parse(slot.startsAt) + 3_600_000).toISOString(),
  })
  assert(offer)
  const { game } = await service(db, p, 'P01', null, { action: 'publish', offer })
  assert(game)
  const { id } = game
  const { game: held } = await service(db, p, 'V', id, {
    action: 'grant', calendarReference: 'Local-hold', attested: true, id, version: game.version,
  })
  assert(held?.canReject)
  const certificate = join(dir, 'cert.pem')
  const privateKey = join(dir, 'key.pem')
  execFileSync('openssl', ['req', '-x509', '-nodes', '-days', '1', '-newkey', 'rsa:2048',
    '-keyout', privateKey, '-out', certificate, '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  const settings = save('settings', {
    bind: '127.0.0.1', profiles: [file], key: privateKey, certificate, webPort, teamOrigin,
  })
  process.env.QUORATE_ENABLE_TESTNET = '1'
  const server = await startPhone(settings)
  t.after(server.stop)
  return { p, id, teamOrigin, version: held.version, code: playerInviteCode(p, id, 'P01') }
}

test('a team-only HTTPS listener rejects desk and signer credentials and preserves a stale decision', async t => {
  const { p, id, teamOrigin: origin, code, version } = await setup(t, 5240)
  type Result = { status?: number; view: TestnetView & { refreshGame?: true }; issued?: string }
  const api = `/api/testnet?id=${id}`
  const send = (input?: object, extra: Record<string, string> = {}, path = api) => new Promise<Result>((resolve, reject) => {
    const req = request(origin + path, {
      method: input ? 'POST' : 'GET', rejectUnauthorized: false,
      headers: { origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...extra },
    }, response => {
      let body = ''
      response.setEncoding('utf8').on('data', chunk => { body += chunk })
      response.on('end', () => resolve({
        status: response.statusCode, issued: response.headers['set-cookie']?.[0], view: body ? JSON.parse(body) : {},
      }))
    })
    req.on('error', reject)
    req.end(input && JSON.stringify(input))
  })
  const anonymous = await send()
  assert.equal(anonymous.view.teamInvite, true)
  assert.equal(anonymous.view.actor, null)
  assert.equal(anonymous.view.game, null)
  assert.equal(anonymous.view.device, undefined)
  for (const path of ['/api/testnet', '/pair', '/api/player-code', '/dashboard/testnet', '/wallet'])
    assert.equal((await send(undefined, {}, path)).status, 404)
  assert.equal((await send(undefined, { 'Sec-Fetch-Site': 'same-site' })).status, 403)
  assert.equal((await send(undefined, { 'X-Forwarded-Host': 'other.invalid' })).status, 403)
  const login = { action: 'login', code }
  assert.equal((await send(login, { origin: 'https://127.0.0.1:8443' })).status, 403)
  for (const code of ['code-V', 'code-P01', 'code-P09', 'code-P10', 'code-P11', 'practice']) {
    const denied = await send({ action: 'login', code })
    assert.equal(denied.status, 409)
    assert.equal(denied.issued, undefined)
  }
  const first = await send(login)
  assert.equal(first.view.actor, 'P01')
  assert(first.issued)
  assert(first.issued.startsWith(`${teamCookieName}=`))
  assert.match(first.issued, /Secure; HttpOnly; SameSite=Strict/)
  const cookie = first.issued.split(';')[0]
  assert.equal((await send(undefined, { cookie: `${cookie}; ${cookie}` })).view.actor, null)
  assert.equal((await send(undefined, { cookie: cookie.replace(teamCookieName, deviceCookieName) })).view.actor, null)
  const join = { action: 'join', id, version, limit: '7.20' }
  for (const owner of ['V', 'P02', 'P10', '']) {
    assert.equal((await send(join, { cookie, 'X-Quorate-Actor': owner })).status, 409)
  }
  const player = { cookie, 'X-Quorate-Actor': 'P01' }
  assert.equal((await send(join, player)).view.game?.limit, '7.20')
  const stale = await send(join, player)
  assert.equal(stale.status, 409)
  assert.equal(stale.view.refreshGame, true)
  assert.equal((await load(db, p, id))[0].attempts.length, 1)
  const second = await send({ action: 'login', code: playerInviteCode(p, id, 'P02') })
  assert.equal(second.view.actor, 'P02')
  assert.equal(second.view.game?.limit, null)
  assert.deepEqual(second.view.game?.proofs, [])
  assert.match((await send({ action: 'logout' }, player)).issued ?? '', /Max-Age=0/)
})

if (process.env.QUORATE_TEST_WEB_PORT) {
  const { chromium, webkit } = await import('@playwright/test')
  for (const target of [chromium, webkit]) test(`a player reviews a simulated hold over private HTTPS in ${target.name()}`, async t => {
    const { p, id, teamOrigin, code } = await setup(t, Number(process.env.QUORATE_TEST_WEB_PORT))
    const browser = await target.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({
      viewport: target === chromium ? { width: 375, height: 812 } : { width: 390, height: 844 },
      ignoreHTTPSErrors: true, reducedMotion: 'reduce', timezoneId: 'UTC',
    })
    page.setDefaultTimeout(8000)
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const invitation = `${teamOrigin}/dashboard/testnet/${id}`
    await page.goto(invitation)
    await page.getByLabel('Access code').fill(code)
    await click('View invitation')
    await page.getByText('Player P01', { exact: true }).waitFor()
    await page.getByText(/Quorate signs the payment/).waitFor()
    assert.equal(await page.getByRole('button', { name: /Cancel game|Close joining/ }).count(), 0)
    await page.getByRole('radio', { name: /7\.20/ }).check()
    await click('Review hold')
    assert.equal((await load(db, p, id))[0].attempts.length, 0)
    await click('Hold up to 7.20 test CKB')
    await page.getByRole('heading', { name: 'Reserving your limit' }).waitFor()
    const simulated = wallets()
    for (let n = 0; n < 8; n++) if (!await tick(db, p, simulated.port, id)) break
    assert.equal(simulated.holds.size, 1)
    assert.equal(simulated.paid.size, 0)
    await page.reload()
    await page.getByRole('heading', { name: 'Limit held' }).waitFor()
    assert.equal(page.url(), invitation)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()?.width)
    await click('Disconnect')
    await page.getByLabel('Access code').waitFor()
  })
}
