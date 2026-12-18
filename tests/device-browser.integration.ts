import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import { chromium, webkit } from '@playwright/test'

const origin = 'https://wallet.example.test:8734'
const phoneOrigin = 'https://wallet.example.test:8735'
const game = 'bc'.repeat(24)
const practice = 'de'.repeat(24)
const venue = `02${'ab'.repeat(32)}`
const pubkey = `03${'cd'.repeat(32)}`
const chain = '0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606'
const hash = `0x${'a'.repeat(64)}`
const file = (path: string) => readFileSync(new URL(`../apps/web/server/device/${path}`, import.meta.url))
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin' }

// Only SDK, HTTPS and control transport are simulated. Exercise the actual browser
// module graph, encrypted IndexedDB vault, tab lock, consent and local journal.
const sdk = `
export const randomSecretKey = () => crypto.getRandomValues(new Uint8Array(32))
export class Fiber {
  getDefaultConfig() {return '  bootnode_addrs: []\\n  chain: testnet'}
  async start() {}
  async listPeers() {return {peers:localStorage.getItem('asleep') ? [] : [{pubkey:'${venue}'}]}}
  async connectPeer() {localStorage.removeItem('asleep')}
  async nodeInfo() {return {pubkey:'${pubkey}',version:'0.11.0-rc2',chain_hash:'${chain}',default_funding_lock_script:{}}}
  async abandonChannel({channel_id}) {
    if (channel_id !== '${hash}') throw new Error('Wrong channel')
    localStorage.setItem('proposal','cancelled')
  }
  async listChannels() {
    if (localStorage.getItem('proposal') === 'cancelled') return {channels:[]}
    if (localStorage.getItem('proposal') === 'stalled') return {channels:[{channel_id:'${hash}',pubkey:'${venue}',
      created_at:'0x1',is_public:false,is_one_way:false,channel_outpoint:null,
      state:{state_name:'NegotiatingFunding',state_flags:'OUR_INIT_SENT|INIT_SENT'}}]}
    return {channels:[{pubkey:'${venue}',is_public:false,is_one_way:false,
    enabled:true,state:{state_name:'ChannelReady'},local_balance:'0x4a817c800',offered_tlc_balance:'0x0'}]}}
  async parseInvoice() {return {invoice:{currency:'Fibt',amount:'720000000',signature:'0a'.repeat(104),
    data:{timestamp:String(Date.now()),payment_hash:'${hash}',attrs:[{expiry_time:'0x258'},{feature:[]},
      {final_htlc_minimum_expiry_delta:'9600000'},{hash_algorithm:'sha256'},{payee_public_key:'${venue}'}]}}}}
  async sendPayment() {
    localStorage.setItem('sends', String(Number(localStorage.getItem('sends')) + 1))
    throw new Error('Reply lost')
  }
}`
for (const engine of [chromium, webkit]) test(`${engine.name()} device checks browser support before pairing or recovering an interrupted payment`, async t => {
  const browser = await engine.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' })
  let pinned: string | null = null
  const sessions = new Set<string>()
  const decisions: string[] = []
  let invitation = practice
  let checks = 0
  let reviews = 0
  let withdrawals = 0
  let permitted = false
  const now = Date.now()
  const request = {
    actor: 'P10', game, amount: '7.20', limit: '7.20', payee: venue, hash, late: false,
    invoice: 'fibt7200000001fixture', until: now + 90_000, slot: { venue: 'Training pitch', total: '72.00',
      deadline: new Date(now + 60_000).toISOString(), startsAt: new Date(now + 3_600_000).toISOString() },
  }
  await context.route('**/*', async route => {
    const path = new URL(route.request().url()).pathname
    const asset = (contentType: string, body: string | Buffer) => route.fulfill({ headers, contentType, body })
    if (path === '/') return asset('text/html', file('index.html'))
    if (path === '/style.css') return asset('text/css', file('style.css'))
    if (path === '/font.woff2') return asset('font/woff2', file('../../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-standard-normal.woff2'))
    if (path === '/inter.woff2') return asset('font/woff2', file('../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))
    if (path === '/sdk.js') return asset('text/javascript', sdk)
    if (/^\/(client|connection|review|node)\.js$/.test(path))
      return asset('text/javascript', stripTypeScriptTypes(file(`${path.slice(1, -3)}.ts`).toString()))
    if (route.request().method() !== 'POST') return route.abort()
    const json = (value: object) => route.fulfill({ headers, json: value })
    const body = route.request().postDataJSON()
    if (path === '/available') return json({ available: !pinned })
    if (path === '/session') {
      sessions.add(body.auth)
      return json({ peer: '/dns4/wallet.example.test/tcp/8734/wss/p2p/example', venue, chain, pinned, phoneOrigin })
    }
    if (path === '/identity') {
      pinned = body.pubkey
      return json({ connected: true })
    }
    if (path === '/opening') {
      assert.equal(body.id, hash)
      if (body.withdraw) withdrawals++
      return json({ clear: !body.withdraw || permitted })
    }
    if (path === '/setup') return json({
      funded: true, invite: `${phoneOrigin}/dashboard/testnet/${invitation}`, receipt: decisions.includes('approved') ? game : null,
    })
    if (path === '/review') {
      reviews++
      return json(decisions.length ? { decision: decisions[0], game } : { request })
    }
    if (path === '/decision') {
      decisions.push(body.decision)
      return json({ recorded: true })
    }
    return route.abort()
  })
  await context.routeWebSocket('wss://wallet.example.test:8734/control', socket => {
    socket.onMessage(value => {
      if (typeof value === 'string' && value.startsWith('check:')) {
        checks++
        socket.send(value)
      }
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const heading = (name: string) => page.getByRole('heading', { name, exact: true }).waitFor()
  const button = (name: string) => page.getByRole('button', { name })
  const receipt = page.getByRole('link', { name: 'Open game receipt' })
  await page.goto(`${origin}/#pair=${'a'.repeat(32)}`)
  if (engine === webkit && await page.evaluate(() => typeof SharedArrayBuffer === 'undefined')) {
    await heading('Browser unsupported')
    assert.equal(sessions.size, 0)
    assert.deepEqual(decisions, [])
    assert.equal(await button('Create device wallet').count(), 0)
    t.diagnostic('WebKit lacks shared memory in this runtime. Verified the pre-pairing block only.')
    return
  }
  await button('Create device wallet').click()
  await heading('Wallet connected')
  assert.equal(new URL(page.url()).hash, '')
  assert.equal(await receipt.count(), 0)
  assert(await page.getByRole('link', { name: 'Open practice invitation' }).isVisible())
  await page.evaluate(id => {
    localStorage.setItem('opening', id)
    localStorage.setItem('proposal', 'stalled')
  }, hash)
  await page.reload()
  await heading('Channel request stalled')
  const cancel = button('Cancel stalled request')
  for (const [width, height] of [[320, 720], [375, 812], [390, 844], [768, 1024], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert(await cancel.isVisible())
  }
  assert.equal(withdrawals, 0)
  await cancel.click()
  await heading('Check channel status')
  assert.equal(await page.evaluate(() => localStorage.getItem('opening')), hash)
  assert.equal(await page.evaluate(() => localStorage.getItem('proposal')), 'stalled')
  permitted = true
  await page.reload()
  await heading('Channel request stalled')
  await cancel.press('Enter')
  await heading('Ready to open a channel')
  assert.equal(withdrawals, 2)
  assert.equal(await page.evaluate(() => localStorage.getItem('opening')), null)
  assert.equal(await page.evaluate(() => localStorage.getItem('proposal')), 'cancelled')
  assert.equal(await page.evaluate(() => localStorage.getItem('sends')), null)
  assert(await button('Open channel').isVisible())
  await page.evaluate(() => localStorage.removeItem('proposal'))
  await page.reload()
  await heading('Wallet connected')
  await page.evaluate(() => {
    localStorage.setItem('asleep', 'yes')
    window.dispatchEvent(new Event('offline'))
    location.hash = 'review'
  })
  await heading('Wallet offline')
  await page.waitForFunction(() => !location.hash)
  assert.equal(reviews, 0)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await heading('7.20 test CKB')
  assert.equal(await page.evaluate(() => localStorage.getItem('asleep')), null)
  assert(checks >= 2)
  for (const [width, height] of [[320, 720], [375, 812], [390, 844], [768, 1024], [1024, 768], [1440, 900], [1800, 950]]) {
    await page.setViewportSize({ width, height })
    assert.equal(await page.evaluate(async () => {
      await document.fonts.ready
      return document.documentElement.scrollWidth
    }), width)
  }
  await button('Approve reservation').click()
  await heading('Check your receipt')
  assert.deepEqual(decisions, ['approved'])
  const href = `${phoneOrigin}/dashboard/testnet/${game}#receipt`
  assert.equal(await receipt.getAttribute('href'), href)
  await page.reload()
  await heading('Wallet connected')
  assert.equal(await receipt.getAttribute('href'), href)
  await page.evaluate(() => { location.hash = 'review' })
  await heading('Already reviewed')
  assert.equal(await receipt.getAttribute('href'), href)
  assert.equal(await page.evaluate(() => localStorage.getItem('sends')), '1')
  assert.deepEqual(decisions, ['approved'])
  await page.close()
  const reopened = await context.newPage()
  reopened.setDefaultTimeout(5000)
  await reopened.goto(origin)
  const recovered = reopened.getByRole('link', { name: 'Open game receipt' })
  const next = reopened.getByRole('link', { name: 'Open practice invitation' })
  await recovered.waitFor()
  assert.equal(await recovered.getAttribute('href'), href)
  assert.equal(await next.getAttribute('href'), `${phoneOrigin}/dashboard/testnet/${practice}`)
  for (const [width, height] of [[320, 720], [375, 812], [390, 844], [768, 1024], [1440, 900]]) {
    await reopened.setViewportSize({ width, height })
    assert.equal(await reopened.evaluate(() => document.documentElement.scrollWidth), width)
    assert(await recovered.isVisible() && await next.isVisible())
  }
  invitation = game
  await reopened.reload()
  await recovered.waitFor()
  assert.equal(await next.count(), 0)
  assert.equal(await reopened.evaluate(() => localStorage.getItem('sends')), '1')
  assert.deepEqual(decisions, ['approved'])
  assert.equal(sessions.size, 1)
  assert.deepEqual(errors, [])
})
