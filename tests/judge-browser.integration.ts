import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { test } from 'node:test'
import { chromium, type Page, webkit } from '@playwright/test'
import type { LiveView } from '../apps/web/lib/live.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { fixture, listen, origin, stop } from './judge-fixture.ts'
import { db } from './temporary-db.ts'

async function inspect(page: Page, stage: string) {
  const label = page.getByText('Real Fiber testnet · test CKB has no cash value · team-run prepared wallets')
  await label.waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, stage)
  const rect = await label.boundingBox()
  assert(rect && rect.y >= 0 && rect.y + rect.height <= (page.viewportSize()?.height ?? 0))
  assert.equal(await page.locator('h1').count(), 1)
  assert.doesNotMatch(await page.locator('main').innerText(), /\b(judges?|desks?|roles?|P\d\d|V|codes?)\b/i)
  assert(await page.locator('a').evaluateAll(links =>
    links.every(link => link instanceof HTMLAnchorElement && link.origin === 'https://usequorate.xyz')))
  assert.equal(await page.locator('select,input[type=password]').count(), 0)
  if (process.env.QUORATE_TEST_SHOTS) {
    await page.screenshot({ path: `${process.env.QUORATE_TEST_SHOTS}/${page.viewportSize()?.width}-${stage}.png`, fullPage: true })
  }
}

for (const target of [chromium, webkit]) test(`a visitor joins, sees the payment and gets a refund in ${target.name()}`, async t => {
  const { https, drain, p, w } = await fixture(t, 2)
  const port = await https(Number(process.env.QUORATE_TEST_WEB_PORT ?? 5240))
  const proxy = createServer()
  proxy.on('connect', (request, browser, head) => {
    if (request.url !== `${new URL(origin).host}:443`) return browser.destroy()
    const local = connect(port, '127.0.0.1', () => {
      browser.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      local.write(head)
      local.pipe(browser).pipe(local)
    })
    local.on('error', error => browser.destroy(error))
    browser.on('error', error => local.destroy(error))
  })
  const proxyPort = await listen(proxy)
  t.after(() => stop(proxy))
  const browser = await target.launch({ proxy: { server: `http://127.0.0.1:${proxyPort}` } })
  try {
    const mobile = target === chromium ? { width: 375, height: 812 } : { width: 390, height: 844 }
    const desktop = { width: 1440, height: 900 }
    const open = async () => {
      const page = await browser.newPage({ viewport: mobile, ignoreHTTPSErrors: true, reducedMotion: 'reduce' })
      page.setDefaultTimeout(12000)
      await page.goto(origin)
      return page
    }
    const page = await open()
    const inspectBoth = async (stage: string) => {
      for (const viewport of [desktop, mobile]) {
        await page.setViewportSize(viewport)
        await inspect(page, stage)
      }
    }
    const heading = (name: string) => page.getByRole('heading', { name, exact: true }).waitFor()
    const write = async (name: string): Promise<LiveView> => {
      const response = page.waitForResponse(r => r.url().includes('/api/testnet') && r.request().method() === 'POST')
      const button = page.getByRole('button', { name, exact: true })
      await button.focus()
      await button.press('Enter')
      const result = await response
      assert.equal(result.status(), 200)
      return result.json()
    }
    const start = 'Play a real testnet game'
    await page.getByRole('button', { name: start }).waitFor()
    assert.equal(await page.getByRole('button').count(), 1)
    assert.equal((await load(db, p)).length, 0)
    await page.getByText(/After collection we cancel the practice booking to show a full refund.*claims it for each team wallet/).waitFor()
    await inspectBoth('landing')
    const first = await write(start)
    assert(first.receipt)
    const { id } = first.receipt
    await drain(id)
    await heading('Set your limit')
    await page.getByText(/Only 7 can afford it/).waitFor()
    assert.equal(await page.getByRole('radio').count(), 3)
    await page.getByText(/team-run wallet reserves/).waitFor()
    await inspectBoth('limits')
    const other = await open()
    assert(first.current)
    await other.getByText(`Another player has until ${first.current.slot.deadline.slice(11, 16)} UTC to join.`).waitFor()
    assert.equal(await other.getByRole('link', { name: /Verify recording B/ }).getAttribute('href'),
      'https://usequorate.xyz/evidence?recording=B#check-receipt')
    await other.getByText(/9 of 10 held/).waitFor()
    assert.equal(await other.locator('button,input,code').count(), 0)
    await inspect(other, 'watching')
    const limit = target === chromium ? '7.20' : '9.00'
    await page.getByRole('radio', { name: new RegExp(limit) }).check()
    if (limit === '9.00') await page.getByText(/reserves 9.00 in 3 holds.*releases 1.80/).waitFor()
    await write(`Join for up to ${limit} test CKB`)
    const step = () => tick(db, p, w.port, id)
    while ((await load(db, p, id))[0].engine.state === 'open') assert(await step())
    await heading('Collecting ten shares')
    await inspectBoth('collecting')
    while ((await load(db, p, id))[0].engine.state !== 'booked') assert(await step())
    await heading('Pitch booked')
    await inspectBoth('booked')
    assert(await step())
    await heading('0 of 10 refunds verified')
    await page.getByText(/Last wallet check · .* UTC/).waitFor()
    await inspectBoth('refund-due')
    await other.getByText(/0 of 10 refunds verified/).waitFor()
    while (w.paid.size < 18) assert(await step())
    await heading('8 of 10 refunds verified')
    await drain(id)
    const read = page.waitForResponse(r => r.url().endsWith('/api/testnet') && r.request().method() === 'GET')
    await page.reload()
    const { receipt }: LiveView = await (await read).json()
    assert(receipt)
    await heading('Practice game cancelled: everyone got their money back')
    const ledger = await page.locator('.booking-content').innerText()
    assert.match(ledger, /Only 7 of the nine teammates could pay 8\.00 test CKB\. With you, all ten paid 7\.20 each/)
    if (limit === '9.00') assert.match(ledger, /3 holds · 7\.20 collected · 1\.80 released/)
    assert.match(ledger, /You paid\s*7\.20/)
    assert.match(ledger, /You received back\s*7\.20/)
    assert.match(ledger, /Net paid\s*0\.00/)
    assert.match(ledger, /Collected · 10 holds\s*72\.00/)
    assert.match(ledger, /Refunded · 10 players\s*72\.00/)
    assert.match(ledger, limit === '7.20' ? /Released · 14 holds\s*12\.60/ : /Released · 16 holds\s*14\.40/)
    await inspectBoth('refunded')
    const mine = receipt.proofs.filter(proof => proof.yours)
    assert.equal(mine.length, limit === '9.00' ? 4 : 2)
    const toggle = page.getByRole('button', { name: `See my ${mine.length} transfers` })
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.equal(await page.locator('details[open]').count(), 0)
    assert.deepEqual(await page.locator('code:visible').allTextContents(), mine.map(p => p.hash))
    for (const [index, proof] of mine.entries()) {
      const row = await page.locator('#my-transfers li').nth(index).innerText()
      assert(proof.sender && proof.receiver && proof.fee && proof.verifiedAt)
      for (const text of [proof.status, proof.amount, `Sender · ${proof.sender}`, `Receiver · ${proof.receiver}`,
        `Fee · ${proof.fee} test CKB`, proof.verifiedAt.slice(11, 19)]) assert(row.includes(text), text)
    }
    await page.setViewportSize(desktop)
    const position = await toggle.boundingBox()
    assert(position && position.y + position.height <= desktop.height)
    await toggle.press('Space')
    assert.equal(await page.locator('code:visible').count(), 0)
    await toggle.press('Enter')
    await page.getByText('Other team transfers (32)').click()
    assert(await page.locator('.actions').evaluate(el => el.getBoundingClientRect().bottom <=
      (document.querySelector('code')?.getBoundingClientRect().top ?? 0)))
    const hashes = await page.locator('code').allTextContents()
    assert.deepEqual(new Set(hashes), new Set([...w.paid.keys(), ...w.released]))
    for (const width of [320, 375, 390, 768, 826, 829, 1024, 1440, 1800]) {
      await page.setViewportSize({ width, height: 900 })
      await inspect(page, 'proof')
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await inspect(page, 'bottom')
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator('summary').click()
    for (const [name, url] of [['See all recorded runs', 'https://usequorate.xyz/evidence'], ['Back to Quorate', 'https://usequorate.xyz']])
      assert.equal(await page.getByRole('link', { name, exact: true }).getAttribute('href'), url)
    await other.getByRole('button', { name: start }).waitFor()
    assert.equal(await other.locator('code').count(), 0)
    await page.getByText(/only your latest receipt for up to 12 hours.*replaces it/).waitFor()
    const replay = await write('Play again')
    assert(replay.receipt && replay.receipt.id !== id)
    await drain(replay.receipt.id)
    await heading('Set your limit')
    t.mock.method(Date, 'now', () => Date.parse(replay.current?.slot.deadline ?? ''))
    await drain(replay.receipt.id)
    await heading('The game is off. Nobody paid.')
    await page.getByText(/midnight UTC/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Play again' }).count(), 0)
    await inspectBoth('expired')
  } finally {
    await browser.close()
  }
})
