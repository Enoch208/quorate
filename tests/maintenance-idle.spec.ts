import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })

test('F28 leaves the landing page idle for 48 browser hours without starting a booking', async ({ page, baseURL }) => {
  const writes: string[] = []
  const errors: string[] = []
  const origin = new URL(baseURL as string).origin
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!['GET', 'HEAD'].includes(request.method()) || url.origin !== origin) {
      writes.push(request.method() + ' ' + url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  page.on('pageerror', e => errors.push(e.message))
  await page.clock.install()
  await page.goto('/')
  const start = page.locator('.campaign').getByRole('link', { name: 'Try as a player' })
  await expect(start).toBeVisible()
  const opened = await page.evaluate(() => Date.now())
  const hour = 60 * 60 * 1000
  for (let n = 0; n < 48; n++) await page.clock.fastForward(hour)
  expect(await page.evaluate(() => Date.now()) - opened).toBeGreaterThanOrEqual(48 * hour)
  await expect(page).toHaveURL('/')
  await expect(start).toBeVisible()
  expect(errors).toEqual([])
  expect(writes).toEqual([])
})
