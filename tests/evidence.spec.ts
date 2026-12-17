import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('the home page distinguishes simulated prices from recorded payments', async ({ page }) => {
  await page.goto('/')
  const currency = page.locator('#game .currency-note')
  await expect(currency).toHaveText(/Test CKB.*currency.*Fiber and CKB test networks.*no cash value.*simulation.*without a wallet/)
  const explanation = await currency.innerText()
  await page.locator('#funds summary').press('Enter')
  await expect(page.locator('#funds p')).toHaveText(explanation)
  await page.locator('.campaign .watch').press('Enter')
  await expect(page.getByRole('dialog').getByText(explanation)).toBeVisible()
  await page.keyboard.press('Escape')

  const payments = page.getByRole('region', { name: 'What you pay' })
  await expect(payments.getByRole('listitem')).toHaveText([/private limit/, /afford an equal share/, /share falls automatically.*venue owes you the difference/])
  await expect(payments).toContainText('“Owed to you” until the payment arrives')
  await expect(payments).toContainText(/private Fiber game, claim the payment and keep your wallet online.*live practice.*claims refunds automatically/)
  await expect(page.locator('#refund p')).toContainText(/Owed to you.*Simulate receiving.*claims refunds for all ten team wallets.*Claim.*Received/)
  await page.locator('#secured summary').press('Enter')
  await expect(page.locator('#secured p')).toHaveText(/Public games reserve no pitch.*staff hold the slot.*verifies the full payment.*confirm the booking.*refuses.*full refund.*doesn’t guarantee attendance/)
  await expect(page.locator('#fallback p')).toContainText(/released without charge.*refuses.*owes each player/)
  await expect(payments.getByRole('heading', { name: 'Recorded on Fiber testnet' })).toBeVisible()
  await expect(payments.locator('dd span')).toHaveText(['Released', 'Collected', 'Per earlier player'])
  const date = await payments.locator('time').innerText()
  const amounts = await payments.locator('dd').allInnerTexts()
  const price = await payments.locator('dt b').innerText()
  const link = payments.getByRole('link', { name: 'See all recorded runs' })
  await link.press('Enter')
  await expect(page).toHaveURL('/evidence')
  for (const [index, id] of ['F05', 'F19', 'F07'].entries()) {
    const run = page.locator(`#${id}`)
    await expect(run.locator('time')).toHaveText(date)
    expect(amounts[index]).toContain(await run.locator('dd').innerText())
  }
  await expect(page.locator('#F19 h3')).toContainText(price.split(' ')[0])
})

test('public evidence matches the recorded and partial scenarios without a game or wallet session', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/') || request.method() !== 'GET') requests.push(request.url())
  })
  const response = await page.goto('/evidence')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Testnet evidence')
  await expect(page.getByText(/demos on this site are simulations/)).toBeVisible()
  const rows = page.getByRole('main').getByRole('listitem')
  const record = await readFile('docs/verification.md', 'utf8')
  const scenarios = record.split('\n').filter(line => /^\| F\d+ .*\*\*(Recorded|Partial)\*\*/.test(line))
  await expect(rows).toHaveCount(scenarios.length)
  for (const scenario of scenarios) {
    const row = page.locator(`#${scenario.split('|')[1].trim()}`)
    const partial = scenario.includes('**Partial**')
    await expect(row.getByText(partial ? 'Partial' : 'Recorded on testnet', { exact: true })).toBeVisible()
    await expect(row.locator('time')).toHaveText('15 December 2026')
    for (const digest of scenario.match(/\b[a-f0-9]{12}\b/g) ?? []) await expect(row).toContainText(digest)
  }
  await expect(page.locator('#F05')).toContainText('nothing was collected')
  await expect(page.locator('#F19 dd')).toHaveText('72.00 test CKB')
  await expect(page.locator('#F07 dd')).toHaveText('1.80 test CKB')
  await expect(page.locator('#F26 dd')).toHaveText('260')
  await expect(page.locator('#F28')).toContainText('Local test')
  await expect(page.locator('#F20')).toContainText('Physical phone signing remains unverified')
  expect(requests).toEqual([])
})

test('the demo sidebar links to readable evidence on phones and desktop', async ({ page }) => {
  await page.goto('/demo')
  const link = page.getByRole('navigation', { name: 'Explore' }).getByRole('link', { name: 'Recorded Fiber runs' })
  await link.click()
  await expect(page).toHaveURL('/evidence')
  await expect(link).toHaveAttribute('aria-current', 'page')
  for (const [width, height] of [[375, 812], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await expect(page.locator('#F05 dd')).toHaveCSS('font-variant-numeric', 'tabular-nums')
    if (width < 901) {
      const trigger = page.getByRole('button', { name: 'Open sidebar' })
      await trigger.click()
      await expect(link).toHaveAttribute('aria-current', 'page')
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
    }
  }
})

test('the receipt check matches the three recorded games without a wallet or private request', async ({ page }) => {
  const requests: string[] = []
  page.on('request', req => {
    if (new URL(req.url()).pathname.startsWith('/api/') || req.method() !== 'GET') requests.push(req.url())
  })
  await page.goto('/evidence#check-receipt')
  const check = page.getByRole('region', { name: 'Verify a signed team recording' })
  await expect(check).toContainText('Your live receipt stays on the live site')
  await expect(check).toContainText(/ends at booking.*F19 used a different wallet/)
  const result = check.getByRole('status')
  await expect(check.getByRole('radio', { name: 'Booked' })).toBeChecked()
  const options = [
    { id: 'A', label: 'Booked', totals: ['12.60', '72.00', '0.00', '72.00'], count: 10, transfers: 24 },
    { id: 'A0', label: 'Unfilled', totals: ['77.40', '0.00', '0.00', '0.00'], count: 9, transfers: 23 },
    { id: 'B', label: 'Late pair', totals: ['0.00', '86.40', '14.40', '72.00'], count: 10, transfers: 34 },
  ]
  for (const { id, label, totals, count, transfers } of options) {
    const radio = check.getByRole('radio', { name: `${id} ${label}` })
    await radio.check()
    await expect(result).toBeEmpty()
    await expect(check.getByRole('heading', { name: /Expected totals/ })).toBeVisible()
    await expect(check.locator('dd')).toHaveText(totals)
    await expect(check.getByRole('link', { name: 'Download JSON' })).toHaveAttribute('href', `/evidence-data/${id}.json`)
    await check.getByRole('button', { name: 'Verify recording' }).press('Enter')
    await expect(result).toHaveText(`Signature verified. Balances match across ${transfers} transfers.`)
    await expect(check.getByRole('heading', { name: /Checked totals/ })).toBeVisible()
    await expect(check.locator('dd')).toHaveText(totals)
    await check.getByText(`Player balances (${count})`).press('Enter')
    await expect(check.locator('tbody tr')).toHaveCount(count)
    await check.getByText('How the check works').press('Space')
    const audit = JSON.parse(await readFile(`apps/web/public/evidence-data/${id}.audit.json`, 'utf8'))
    await expect(check.locator('code')).toHaveText(audit.report.sha256)
    await expect(check.getByText(/Quorate checked each transfer/)).toContainText(audit.report.run)
    await expect(check.getByRole('link', { name: 'Download signed report' })).toHaveAttribute('href', `/evidence-data/${id}.audit.json`)
  }
  await expect(check.locator('tbody tr').first().locator('td').nth(3)).toContainText('1.80')
  await expect(check.locator('tbody tr').last().locator('td').nth(3)).toContainText('0.00')
  await expect(check.locator('tbody tr').last().locator('td').last()).toContainText('7.20')
  await expect(check.getByRole('link', { name: /Offline check/ })).toHaveAttribute('href', '/evidence-data/Quorate-check.zip')
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 812 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  expect(requests).toEqual([])
})

test('an altered recording clears the previous result and offers a retry', async ({ page }) => {
  await page.goto('/evidence')
  const check = page.getByRole('region', { name: 'Verify a signed team recording' })
  await check.getByRole('button', { name: 'Verify recording' }).click()
  await expect(check.getByRole('status')).toContainText('Balances match')
  const recording = await readFile('apps/web/public/evidence-data/A.json', 'utf8')
  await page.route('**/evidence-data/A.json', route =>
    route.fulfill({ contentType: 'application/json', body: recording.replace('"7.20"', '"7.21"') }), { times: 1 })
  await check.getByRole('button', { name: 'Check again' }).click()
  await expect(check.getByRole('alert')).toContainText('Couldn’t verify')
  await expect(check.getByRole('status')).toBeEmpty()
  await expect(check.getByText(/Player balances/)).toHaveCount(0)
  await check.getByRole('button', { name: 'Try again' }).click()
  await expect(check.getByRole('status')).toContainText('Balances match')
  await expect(check.getByRole('alert')).toHaveCount(0)
})

test('a modified audit signature cannot verify even when the transaction amounts match', async ({ page }) => {
  const audit = JSON.parse(await readFile('apps/web/public/evidence-data/A.audit.json', 'utf8'))
  audit.signature = (audit.signature[0] === 'A' ? 'B' : 'A') + audit.signature.slice(1)
  await page.route('**/evidence-data/A.audit.json', route => route.fulfill({ json: audit }))
  await page.goto('/evidence')
  const check = page.getByRole('region', { name: 'Verify a signed team recording' })
  await check.getByRole('button', { name: 'Verify recording' }).click()
  await expect(check.getByRole('alert')).toContainText('Couldn’t verify')
  await expect(check.getByRole('status')).toBeEmpty()
  await expect(check.getByText(/Checked totals/)).toHaveCount(0)
  await expect(check.getByRole('link', { name: 'Download signed report' })).toHaveCount(0)
})


test('the judge route links to five checks and explains the holds at ten players', async ({ page }) => {
  await page.goto('/evidence')
  const route = page.getByRole('navigation', { name: 'Three-minute judge route' })
  const start = route.getByRole('link').first()
  await expect(start).toHaveAttribute('href', 'https://live.usequorate.xyz')
  await expect(start).toContainText(/Play on Fiber · choose 9\.00.*Ten team wallets.*One game at a time/)
  await route.getByRole('link', { name: /Busy.*recording B/ }).press('Enter')
  await expect(page.locator('#check-receipt')).toBeInViewport()
  await expect(page.locator('input[value="B"]')).toBeChecked()
  await expect(async () => {
    await page.getByRole('radio', { name: 'B Late pair' }).check()
    await page.getByRole('radio', { name: 'A0 Unfilled' }).check()
    await expect(page).toHaveURL(/recording=A0/, { timeout: 1000 })
  }).toPass()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'A0 Unfilled' })).toBeChecked()
  await route.getByRole('link', { name: /Busy.*recording B/ }).click()
  await expect(page.getByRole('radio', { name: 'B Late pair' })).toBeChecked()
  await page.goto('/evidence')
  await expect(route.getByRole('link')).toHaveCount(7)
  const links = route.locator('a[href^="#"]')
  const stops = ['F05', 'F19', 'F07', 'F11', 'F13']
  await expect(links).toHaveCount(stops.length)
  for (const [index, id] of stops.entries()) {
    await links.nth(index).press('Enter')
    await expect(page).toHaveURL(`/evidence#${id}`)
    await expect(page.locator(`#${id} h3`)).toBeInViewport()
  }
  await expect(links.last()).toContainText('Partial')
  await links.nth(1).press('Enter')
  const figure = page.locator('#F19 figure')
  await expect(figure.locator('figcaption')).toContainText('9.00 test CKB')
  await expect(figure.locator('b')).toHaveText(['7.20', '0.80', '1.00'])
  await expect(figure.locator('.hold-parts span')).toHaveText(['Collected', 'Cancelled', 'Cancelled'])
  await figure.locator('summary').press('Enter')
  await expect(figure.getByText(/A refund is a new payment/)).toBeVisible()
  await page.getByRole('link', { name: 'Read F19 record' }).click()
  await expect(page.locator('#F19 blockquote')).toBeInViewport()
  await page.getByRole('link', { name: 'Back to F19' }).click()
  await expect(page.locator('#F19 h3')).toBeInViewport()
})

test('each run links to a public excerpt from the named guide section', async ({ page }) => {
  await page.goto('/evidence')
  const links = await page.locator('.evidence-source a[href^="/evidence/records"]').evaluateAll(items => items.map(item => item.getAttribute('href')))
  await page.goto('/evidence/records')
  const records = await page.locator('.record-excerpt').evaluateAll(items => items.map(item => ({
    id: item.id,
    source: item.querySelector('.evidence-note')?.textContent,
    quotes: Array.from(item.querySelectorAll('blockquote p'), p => p.textContent),
    back: item.querySelector('a')?.getAttribute('href'),
  })))
  await page.locator('#F07').getByRole('link', { name: /Verify recording B/ }).click()
  await expect(page.getByRole('radio', { name: 'B Late pair' })).toBeChecked()
  await expect(page.locator('#F07').getByRole('link', { name: 'Verify recording B' })).toHaveAttribute('href', '/evidence?recording=B#check-receipt')
  expect(links).toEqual(records.map(record => `/evidence/records#${record.id}`))
  for (const { id, source, quotes, back } of records) {
    const [path, heading] = (source ?? '').split(' · ')
    expect(path).toMatch(/^docs\/[a-z-]+\.md$/)
    const file = await readFile(path, 'utf8')
    const section = file.split(`# ${heading}\n`)[1]?.split(/\n##? /)[0]
    expect(quotes.length).toBeGreaterThan(0)
    for (const quote of quotes) expect(section, id).toContain(quote)
    expect(back).toBe(`/evidence#${id}`)
  }
})
