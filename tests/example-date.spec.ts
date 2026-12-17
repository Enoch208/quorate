import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'Africa/Lagos' })

test('an open demo advances at London midnight without losing the chosen limit', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-16T23:59:00Z') })
  await page.goto('/demo')
  await expect(page.locator('.kickoff')).toContainText('17 Dec 2026')
  await page.getByRole('radio', { name: /8\.00/ }).check()
  await page.clock.fastForward(61_000)
  await expect(page.locator('.kickoff')).toContainText('24 Dec 2026')
  await expect(page.getByRole('radio', { name: /8\.00/ })).toBeChecked()
})

test('the preview, dashboard and walkthroughs agree at the December freeze', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T18:00:00Z'))
  await page.goto('/')
  await expect(page.locator('.phone-game')).toContainText('24 Dec · 19:00 GMT')
  await expect(page.locator('.invitation')).toContainText('24 Dec 2026')
  const when = /^Thu,? 24 Dec 2026 · 19:00–20:00 GMT(?:\+0)?$/
  await page.goto('/dashboard')
  await expect(page.locator('.highlight-game p span')).toHaveText(when)
  await page.goto('/demo')
  await expect(page.locator('.fixture')).toContainText('17:00 GMT')
  await expect(page.locator('.kickoff')).toHaveText(when)
  await page.getByRole('button', { name: /Join for up to/ }).click()
  await expect(page.locator('.ledger')).toContainText('Your share7.20')
  await expect(page.locator('.kickoff')).toHaveText(when)
  await page.goto('/demo/returns')
  await expect(page.locator('.kickoff')).toHaveText(when)
})
