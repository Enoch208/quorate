import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createECDH, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { chromium } from '@playwright/test'
import { deviceDecisions } from '../apps/web/server/device/decisions.ts'
import { settings } from '../apps/web/server/device/seats.ts'
import { endpoint, testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { profile } from './wallet-fixture.ts'
import { walletLink } from '../apps/web/server/signer/request.ts'

const random = (n: number) => randomBytes(n).toString('hex')
const key = () => createECDH('secp256k1').generateKeys('hex', 'compressed')
const bind = '127.0.0.1'
async function listen(server: Server) {
  server.listen(0, bind)
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  return address.port
}

async function setup(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'device-seats-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cert = join(dir, 'cert.pem')
  const tlsKey = join(dir, 'key.pem')
  execFileSync('openssl', ['req', '-x509', '-nodes', '-days', '1', '-newkey', 'rsa:2048',
    '-keyout', tlsKey, '-out', cert, '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  chmodSync(tlsKey, 0o600)
  const venueKey = key()
  const shared = { version: '0.11.0-rc2', chain_hash: testnetChain, tlc_min_value: '0x0' }
  const info = () => ({ ...shared, pubkey: key(), default_funding_lock_script: {
    code_hash: `0x${random(32)}`, hash_type: 'type', args: `0x${random(20)}`,
  } })
  const venueInfo = { ...info(), pubkey: venueKey }
  const players = Array.from({ length: 10 }, () => ({
    ...info(), default_funding_lock_script: { ...venueInfo.default_funding_lock_script, args: `0x${random(20)}` },
  }))
  const invoices = players.map(() => {
    const payment_hash = `0x${random(32)}`
    const invoice = { currency: 'Fibt', amount: '0x2aea5400', signature: '0a'.repeat(104), data: {
      payment_hash, timestamp: `0x${Date.now().toString(16)}`, attrs: [{ expiry_time: '0x258' }, { feature: [] },
        { final_htlc_minimum_expiry_delta: '0x927c00' }, { hash_algorithm: 'sha256' }, { payee_public_key: venueKey }],
    } }
    return { invoice, invoice_address: `fibt7200000001${random(16)}`, status: 'Open' }
  })
  const rpc = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    const { id, method, params } = JSON.parse(raw)
    const result = method === 'node_info' ? venueInfo : method === 'list_peers' ? { peers: players } :
      method === 'get_invoice' ? invoices.find(i => i.invoice.data.payment_hash === params[0].payment_hash) :
        method === 'parse_invoice' ? invoices.find(i => i.invoice_address === params[0].invoice) : undefined
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  t.after(() => { rpc.close() })
  const venue = { key: venueKey, url: `http://${bind}:${await listen(rpc)}` }
  const spare = Array.from({ length: 12 }, () => createServer())
  const [listenPort, peerPort, ...ports] = await Promise.all(spare.map(listen))
  const origin = `https://${bind}:${listenPort}`
  const phoneOrigin = 'https://www.usequorate.xyz'
  const game = random(24)
  const now = Date.now()
  const time = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
  const configs = ports.map((gatewayPort, i) => {
    const actor = `P${String(i + 1).padStart(2, '0')}`
    const token = random(32)
    const code = random(16)
    const cfg = { actor, gatewayPort, token, code, bind, listenPort, origin, phoneOrigin, peerPort, venue, cert,
      key: tlsKey, pairUntil: now + 120_000 }
    const path = join(dir, `${actor}.json`)
    writeFileSync(path, JSON.stringify(cfg), { mode: 0o600 })
    const { invoice, invoice_address } = invoices[i]
    const link = (owner: string) => new URL(walletLink(origin, token, {
      actor: owner, game, amount: '7.20', limit: '7.20', payee: venueKey, late: false, until: now + 120_000,
      invoice: invoice_address, hash: invoice.data.payment_hash,
      slot: { venue: 'Test venue', total: '72.00', startsAt: time(30), deadline: time(10), inventory: {
        mode: 'operator', practice: false, resource: 'pitch 1', timeZone: 'UTC', endsAt: time(90),
      } },
    })).hash.slice(1)
    return { cfg, path, owner: players[i], link, invoice }
  })
  const args = ['--independent', ...configs.map(item => item.path)]
  assert.throws(() => settings(args.slice(0, -1)))
  assert.throws(() => settings(['--independent', ...args.slice(1).reverse()]))
  assert.throws(() => settings([configs[0].path]))
  await Promise.all(spare.map(server => new Promise<void>(resolve => server.close(() => resolve()))))
  const service = spawn(process.execPath, ['apps/web/server/device/index.ts', ...args], {
    env: { ...process.env, QUORATE_ENABLE_TESTNET: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(() => { service.kill() })
  await Promise.race([
    once(service.stdout, 'data'),
    once(service, 'exit').then(() => { throw Error('The independent listener failed to start.') }),
  ])
  return { origin, phoneOrigin, configs, game }
}

test('ten independent HTTPS browser vaults sign only their own requests, reconnect and reject reused grants', async t => {
  const { origin, phoneOrigin, configs, game } = await setup(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const anonymous = await browser.newContext({ ignoreHTTPSErrors: true })
  assert.equal((await anonymous.request.get(`${origin}/sdk.js`)).status(), 403)
  const headers = { Origin: origin, 'Sec-Fetch-Site': 'same-origin' }
  const wrongSeat = await anonymous.request.post(`${origin}/session`, {
    headers, data: { code: configs[0].cfg.code, auth: random(32), actor: 'P02' },
  })
  assert.equal(wrongSeat.status(), 403)
  const bootstrap = await anonymous.newPage()
  await bootstrap.goto(`${origin}/#pair=${configs[0].cfg.code}`)
  await bootstrap.getByRole('heading', { name: 'Create your wallet' }).waitFor()
  assert.equal(await bootstrap.evaluate(async src => {
    const sdk = await import(src)
    return sdk.randomSecretKey().length
  }, '/sdk.js'), 32)
  await bootstrap.close()
  const screens = [[375, 812], [390, 844], [1440, 900], [320, 720], [768, 1024], [1024, 768], [1800, 950]]
  const p = { ...profile(), device: true, independent: true, walletOrigin: origin,
    nodes: { V: configs[0].cfg.venue, ...Object.fromEntries(configs.map(({ cfg, owner }) =>
      [cfg.actor, { key: owner.pubkey, token: cfg.token, url: `http://${bind}:${cfg.gatewayPort}` }])) } }
  await Promise.all(configs.map(async ({ cfg, owner, link, invoice, path }, i) => {
    const [width, height] = screens[i % screens.length]
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, reducedMotion: 'reduce' })
    const { actor, token, gatewayPort, code, venue } = cfg
    const other = configs[(i + 1) % configs.length]
    await context.route(`${origin}/sdk.js`, async route => {
      assert.match(await route.request().headerValue('cookie') ?? '', /__Host-device-/)
      await route.fulfill({ contentType: 'text/javascript', body: `
        export const randomSecretKey = () => crypto.getRandomValues(new Uint8Array(32))
        export class Fiber {
          getDefaultConfig() {return '  bootnode_addrs: []\\n  chain: testnet'}
          async start() {}
          async nodeInfo() {return ${JSON.stringify(owner)}}
          async listPeers() {return {peers:[{pubkey:'${venue.key}'}]}}
          async listChannels() {return {channels:[{pubkey:'${venue.key}',is_public:false,is_one_way:false,
            enabled:true,state:{state_name:'ChannelReady'},local_balance:'0x4a817c800',offered_tlc_balance:'0x0'}]}}
          async parseInvoice() {return {invoice:${JSON.stringify(invoice)}}}
          async sendPayment({payment_hash}) {
            if (payment_hash !== '${invoice.data.payment_hash}') throw Error('Wrong invoice')
            localStorage.setItem('sends', String(Number(localStorage.getItem('sends')) + 1))
            return {status:'Inflight',payment_hash,fee:'0x0'}
          }
        }` })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    const heading = async (name: string) => {
      await page.getByRole('heading', { name, exact: true }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
    await page.goto(`${origin}/#pair=${code}`)
    await heading('Create your wallet')
    assert.equal(await page.locator('#network').innerText(), `Device wallet · Player ${actor}`)
    await page.getByRole('button', { name: 'Create device wallet' }).press('Enter')
    await heading('Wallet connected')
    const gateway = endpoint({ url: `http://${bind}:${gatewayPort}`, key: owner.pubkey, token })
    await gateway.verify()
    await assert.rejects(gateway.rpc('send_payment', {}))
    const replay = await anonymous.request.post(`${origin}/session`, { headers, data: { auth: random(32), code, actor } })
    assert.equal(replay.status(), 403)
    for (const wrong of [other.link(other.cfg.actor), link(other.cfg.actor)]) {
      const denied = await context.request.post(`${origin}/review`, { headers, data: { link: wrong } })
      assert.equal(denied.status(), 403)
    }
    const own = link(actor)
    await page.evaluate(value => { location.hash = value }, own)
    await heading('7.20 test CKB')
    assert.equal(await page.evaluate(() => localStorage.getItem('sends')), null)
    await page.getByRole('button', { name: 'Approve reservation' }).click()
    await heading('Submitted to Fiber')
    await page.reload()
    await heading('Wallet connected')
    const receipt = page.getByRole('link', { name: 'Open game receipt' })
    assert.equal(await receipt.getAttribute('href'), `${phoneOrigin}/dashboard/testnet/${game}#receipt`)
    await page.evaluate(value => { location.hash = value }, own)
    await heading('Already reviewed')
    assert.equal(await page.evaluate(() => localStorage.getItem('sends')), '1')
    await gateway.verify()
    const channel = `0x${random(32)}`
    writeFileSync(`${path}.channel`, channel, { mode: 0o600 })
    assert.throws(() => deviceDecisions(path, p, other.cfg.actor), /DEVICE_PROFILE_CHANGED/)
    const proof = deviceDecisions(path, p, actor)
    try {
      const hash = invoice.data.payment_hash
      proof.verify(game, { hash, approval: { status: 'approved', until: cfg.pairUntil }, signed: '', secret: '',
        leg: 'demo', stage: 'done', next: 0, sent: true },
      { from: actor, to: 'V', hash, amount: 720000000n },
      { sender: 'Success', receiver: 'Paid', status: 'paid', fee: 0n })
      assert.deepEqual(proof.summary(channel), { approvals: 1, refusals: 0, paid: '7.20', receivedBack: '0.00' })
    } finally { proof.close() }
  }))
})
