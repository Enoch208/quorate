import { expect, test } from '@playwright/test'
import { webOrigin } from './web-origin'

test('a playing captain can find a paid receipt with a partial release under either filter', async ({ page }) => {
  const headers = { Origin: webOrigin }
  const created = await page.request.post('/api/games', {
    headers,
    data: {
      venue: 'Haggerston Park', startsAt: '2099-07-21T18:00:00Z', deadline: '2099-07-21T16:00:00Z',
      total: '72.00', seed: 'eight',
    },
  })
  expect(created.ok()).toBeTruthy()
  const { id } = await created.json()
  const url = `/api/games/${id}`
  expect((await page.request.post(url, { headers, data: { action: 'join', limit: '9.00' } })).ok()).toBeTruthy()
  await page.goto('/dashboard/receipts')
  const filter = page.getByRole('combobox', { name: 'Filter records' })
  await filter.selectOption('Released')
  await expect(page.getByText('No results')).toBeVisible()
  expect((await page.request.post(url, { headers, data: { action: 'close' } })).ok()).toBeTruthy()
  await page.goto('/dashboard/games')
  const record = page.locator('.game-row')
  for (const role of ['As captain', 'As player']) {
    await filter.selectOption(role)
    await expect(record).toContainText('Captain + player')
  }
  for (const width of [320, 374, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.evaluate(() => document.fonts.ready)
    const input = page.getByPlaceholder('Venue or date')
    expect(await input.evaluate(element => {
      const text = document.createElement('canvas').getContext('2d')
      if (!text || !(element instanceof HTMLInputElement)) return false
      text.font = getComputedStyle(element).font
      return text.measureText(element.placeholder).width + 20 <= element.clientWidth
    })).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.goto('/dashboard/receipts')
  for (const state of ['Paid', 'Released']) {
    await filter.selectOption(state)
    await expect(record).toContainText('Captain + player')
    await expect(record).toContainText('8.00 paid · 1.00 released')
    await expect(record).toHaveAttribute('href', `/receipts/${id}`)
  }
})
