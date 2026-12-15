import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createECDH } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium, type Page, webkit } from '@playwright/test'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { players, readProfile } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { prepare, register } from '../apps/web/server/payments/standing-setup.ts'
import { standingStatus } from '../apps/web/server/payments/standing-status.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { startPhone } from '../apps/web/server/phone/index.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function privateOrigin() {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>(resolve => server.close(() => resolve()))
  return `https://127.0.0.1:${address.port}`
}

for (const target of [chromium, webkit]) test(
  `weekly HTTPS registration, auto-join after tab closure and wallet refund in ${target.name()}`, async t => {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'weekly-phone-'))
  t.after(() => rmSync(folder, { force: true, recursive: true }))
  const path = (name: string) => join(folder, name)
  const save = (name: string, data: string) => writeFileSync(path(name), data, { mode: 0o600 })
  const origin = await privateOrigin()
  const home = `${origin}/dashboard/testnet`
  const p = profile()
  const nodes = Object.fromEntries(Object.keys(p.nodes).map((id, i) =>
    [id, { key: createECDH('secp256k1').generateKeys('hex', 'compressed'), url: `http://127.0.0.1:${8000 + i}` }]))
  const inventory = { mode: 'operator', resource: p.pool, timeZone: 'UTC', practice: true,
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString() }
  save('source', JSON.stringify({
    chain: testnetChain, key: p.key.toString('hex'), database: 'postgres:///postgres',
    codes: p.codes, nodes, slot: p.slot, inventory,
  }))
  await prepare(path('source'), path('owner'), 'P02', origin)
  const key = path('key.pem')
  const certificate = path('cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', certificate, '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  const start = (name: string) => {
    save('settings', JSON.stringify({ bind: '127.0.0.1', key, certificate,
      profiles: [path(`owner/${name}.json`)], webPort: Number(process.env.QUORATE_TEST_WEB_PORT ?? 5240) }))
    return startPhone(path('settings'))
  }
  // Only the gateway uses this flag. Every profile and signing key is disposable.
  delete process.env.QUORATE_STANDING_NODE
  delete process.env.QUORATE_FIBER_CONFIG
  process.env.QUORATE_ENABLE_TESTNET = '1'
  let server = await start('registration')
  t.after(() => server.stop())
  const browser = await target.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({
    viewport: target === chromium ? { width: 375, height: 812 } : { width: 390, height: 844 }, ignoreHTTPSErrors: true, reducedMotion: 'reduce',
  })
  context.setDefaultTimeout(9000)
  const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
  const phone = await context.newPage()
  await phone.goto(home)
  await phone.getByLabel('Access code').fill('code-P02')
  await click(phone, 'Connect profile')
  await click(phone, 'Create approval key')
  save('public', await phone.getByLabel('Public approval key').inputValue())
  await server.stop()
  register(path('owner'), path('public'))
  const active = readProfile(path('owner/profile.json'))
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${active.pool},now(),true)`
  const { game } = await service(db, active, 'P01', null, { action: 'create' })
  assert(game)
  const id = game.id
  const url = `${home}/${id}`
  const view = async (actor: string) => {
    const { game } = await service(db, active, actor, id)
    assert(game)
    return game
  }
  await service(db, active, 'V', id, { action: 'grant', id, version: game.version,
    calendarReference: 'Test-practice', attested: true })
  server = await start('profile')
  await phone.goto(url)
  await phone.getByText(/Approval key verified for P02/).waitFor()
  await click(phone, 'Set up weekly football')
  await phone.getByLabel('Weekly prompt').selectOption('auto')
  await phone.getByLabel('Game limit').selectOption('7.20')
  await click(phone, 'Review schedule')
  await phone.locator('.weekly-sign').getByRole('checkbox').check()
  await phone.getByLabel('Test wallet access code', { exact: true }).fill('code-P02')
  await click(phone, 'Sign auto-join schedule')
  await phone.getByText('Signed approval receipt', { exact: true }).waitFor()
  await phone.close()
  assert.equal((await standingStatus(db, active)).approval, 'active')
  const drain = async () => {
    for (let step = 0; step < 100; step++) if (!await tick(db, active, w.port, id)) return
    throw new Error('Payment queue did not settle.')
  }
  await drain()
  assert.equal((await view('P02')).held, '7.20')
  assert.equal(w.calls.size, 1)
  for (const actor of players.filter(a => a !== 'P02'))
    await service(db, active, actor, id, { action: 'join', limit: '7.20', id, version: (await view(actor)).version })
  await drain()
  await service(db, active, 'P01', id, { action: 'close', id, version: (await view('P01')).version })
  await drain()
  assert.equal((await view('P02')).paid, '7.20')
  await service(db, active, 'V', id, { action: 'confirm', id, version: (await view('V')).version })
  await service(db, active, 'V', id, { action: 'cancel', id, version: (await view('V')).version })
  const receipt = await context.newPage()
  await receipt.goto(url)
  await click(receipt, 'Claim 7.20 test CKB')
  const request = receipt.waitForResponse(r => r.url().includes('/api/testnet') && r.request().method() === 'POST')
  await click(receipt, 'Request 7.20 test CKB')
  assert.equal((await request).status(), 200)
  await drain()
  assert.equal((await view('P02')).received, '7.20')
  assert.equal((await standingStatus(db, active)).occurrences, 1)
  await receipt.reload()
  await receipt.getByText(/Approval key verified for P02/).waitFor()
  assert(await receipt.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})
