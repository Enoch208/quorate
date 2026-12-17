import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { test } from 'node:test'
import { chromium, type Page, webkit } from '@playwright/test'
import { fixture, listen, origin, stop } from './judge-fixture.ts'

async function inspect(page: Page, stage: string) {
  await page.getByText(/Real Fiber testnet game on team-run prepared wallets.*test CKB with no cash value/).waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, stage)
  assert(await page.locator('a').evaluateAll(links =>
    links.every(link => link instanceof HTMLAnchorElement && link.origin === location.origin)))
  assert.equal(await page.getByText(/Copy phone link|Review in wallet|browser wallet/).count(), 0)
  if (process.env.QUORATE_TEST_SHOTS) {
    await page.screenshot({ path: `${process.env.QUORATE_TEST_SHOTS}/${page.viewportSize()?.width}-${stage}.png`, fullPage: true })
  }
}

for (const target of [chromium, webkit]) test(`judge plays through the HTTPS desk with prepared wallets in ${target.name()}`, async t => {
  const { https, drain } = await fixture(t)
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
    const viewport = target === chromium ? { width: 375, height: 812 } : { width: 390, height: 844 }
    const open = async () => {
      const page = await browser.newPage({ viewport, ignoreHTTPSErrors: true, reducedMotion: 'reduce' })
      page.setDefaultTimeout(8000)
      await page.goto(origin)
      await page.getByLabel('Judge code').waitFor()
      await inspect(page, 'sign-in')
      await page.getByLabel('Judge code').fill('judge code')
      await page.getByLabel('Judge code').press('Enter')
      await page.getByRole('button', { name: 'Disconnect' }).waitFor()
      return page
    }
    const page = await open()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const click = (name: string) => button(name).click()
    const write = async (name: string) => {
      const response = page.waitForResponse(r => r.url().includes('/api/testnet') && r.request().method() === 'POST')
      await click(name)
      assert.equal((await response).status(), 200)
    }
    const role = async (value: string) => {
      await page.getByLabel('Practice role').selectOption(value)
      await write('Switch role')
      await page.getByRole('heading', { level: 2 }).first().waitFor()
    }
    await inspect(page, 'publish')
    await click('Publish testnet invitation')
    await page.waitForURL(/\/dashboard\/testnet\/[a-f0-9]{48}$/)
    const id = page.url().slice(-48)
    await role('V')
    await page.locator('[name=attested]').check()
    await write('Grant exclusive slot')
    await role('P01')
    await click('Review nine practice players')
    await inspect(page, 'lineup')
    await page.getByRole('checkbox').check()
    await write('Hold up to 77.40 test CKB')
    await drain(id)
    const other = await open()
    await other.getByText(/A game is running/).waitFor()
    await other.getByText(/9 of 10 players/).waitFor()
    await inspect(other, 'busy')
    assert.equal(await other.getByLabel('Practice role').count(), 0)
    await role('P10')
    await page.getByRole('radio', { name: /7\.20/ }).check()
    await inspect(page, 'limit')
    await click('Review hold')
    await write('Hold up to 7.20 test CKB')
    await drain(id)
    await role('P01')
    await click('Close joining')
    await write('Close and collect')
    await drain(id)
    await role('V')
    await click('Review reservation')
    await write('Confirm reservation')
    await page.reload()
    await page.getByRole('heading', { name: 'Pitch booked' }).waitFor()
    const ledger = page.locator('.ledger')
    assert.match(await ledger.innerText(), /Collected from players\s*72\.00\s*Released without charge\s*12\.60/)
    await inspect(page, 'booked')
    await page.getByText('Payment details (24)').click()
    await inspect(page, 'proofs')
    await page.getByText('Payment details (24)').click()
    await page.evaluate(() => window.scrollTo(0, 0))
    for (const width of [320, 768, 1024, 1440, 1800]) {
      await page.setViewportSize({ width, height: 900 })
      await inspect(page, 'booked')
    }
  } finally {
    await browser.close()
  }
})
