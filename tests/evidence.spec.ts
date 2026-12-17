import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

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
  const link = page.getByRole('navigation', { name: 'Explore' }).getByRole('link', { name: 'Testnet evidence' })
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
