import { expect, test } from '@playwright/test'

test('disabled testnet links and old invitations lead to recorded runs', async ({ page }) => {
  for (const path of ['/dashboard/testnet', `/dashboard/testnet/${'a'.repeat(48)}`]) {
    await page.goto(path)
    await expect(page).toHaveURL('/evidence')
    await expect(page.locator('h1')).toHaveText('Testnet evidence')
    await expect(page.getByLabel('Access code')).toHaveCount(0)
  }
  await page.goto('/dashboard')
  await expect(page.locator('a[href="/dashboard/testnet"]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Recorded Fiber runs' }).click()
  await expect(page).toHaveURL('/evidence')
  await page.getByRole('button', { name: /Search/ }).click()
  await page.getByRole('searchbox').fill('Fiber')
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Recorded Fiber runs' })).toHaveAttribute('href', '/evidence')
})

for (const width of [390, 1440]) {
  test(`a captain keeps their draft and review until publication at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/games/new')
    const venue = page.getByRole('textbox', { name: 'Venue' })
    await venue.fill('Mile End Park')
    await page.locator('[name=startsAt]').fill('2099-06-30T18:30')
    await page.locator('[name=lead]').selectOption('4')
    await page.getByRole('radio', { name: '108.00' }).check()
    await page.locator('[name=seed]').selectOption('eight')
    const runs = page.getByRole('link', { name: 'See recorded Fiber runs' })
    await expect(runs).toHaveAttribute('href', '/evidence')
    await runs.press('Enter')
    await expect(page).toHaveURL('/evidence')
    await page.goBack()
    await expect(venue).toHaveValue('Mile End Park')
    await expect(page.locator('[name=startsAt]')).toHaveValue('2099-06-30T18:30')
    await expect(page.locator('[name=lead]')).toHaveValue('4')
    await expect(page.locator('[name=seed]')).toHaveValue('eight')
    await expect(page.getByRole('radio', { name: '108.00' })).toBeChecked()
    await page.getByRole('button', { name: 'Review invitation' }).click()
    await expect(page.locator('h1')).toHaveText('Review the invitation.')
    await page.reload()
    await expect(page.locator('.fixture')).toContainText('Mile End Park')
    await page.getByRole('button', { name: 'Publish invitation' }).click()
    await expect(page).toHaveURL(/\/games\/[a-f0-9]{48}$/)
    await page.goto('/games/new')
    await expect(venue).toHaveValue('Riverside')
  })
}
