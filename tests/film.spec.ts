import { expect, test } from '@playwright/test'

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`the film plays on demand and gives focus back at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const requests: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/art/booking.mp4')) requests.push(request.url())
    })
    await page.goto('/')
    const background = page.locator('.horizon').first()
    await expect(background).toHaveJSProperty('paused', false)
    expect(requests).toHaveLength(0)
    for (const location of ['.campaign', '.pitch']) {
      const trigger = page.locator(location).getByRole('button', { name: /Watch demo/ })
      await trigger.evaluate((button) => button.scrollIntoView({ behavior: 'instant', block: 'center' }))
      await trigger.press('Enter')
      const modal = page.getByRole('dialog', { name: /booking demo/ })
      await expect(modal).toBeVisible()
      await expect(background).toHaveJSProperty('paused', true)
      const movie = page.locator(`${location} .film video`)
      await expect(movie).toBeInViewport({ ratio: 0.99 })
      await expect.poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.1)
      await expect(movie).toHaveJSProperty('duration', 20)
      await expect(movie).toHaveJSProperty('muted', true)
      await modal.getByRole('button', { name: 'Pause video' }).click()
      await expect(movie).toHaveJSProperty('paused', true)
      await modal.getByRole('slider').fill('17')
      await expect.poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(17, 1)
      await modal.getByRole('button', { name: 'Play video', exact: true }).click()
      await expect.poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(17.1)
      await page.screenshot({ path: test.info().outputPath(`film${location}.png`) })
      if (location === '.campaign') await page.keyboard.press('Escape')
      else await modal.getByRole('button', { name: 'Close video' }).click()
      await expect(movie).toHaveJSProperty('paused', true)
      await expect(trigger).toBeFocused()
      if (location === '.campaign') await expect(background).toHaveJSProperty('paused', false)
    }
  })

  test(`receipt decimals align at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/demo/returns')
    await page.getByRole('button', { name: /Add two players/ }).click()
    const amounts = page.locator('.ledger>div:not(:last-child) dd')
    await expect(amounts).toHaveCount(5)
    await page.evaluate(() => document.fonts.ready)
    const offsets = await amounts.evaluateAll((items) => items.map((item) => {
      const text = item.firstChild
      if (!text?.textContent) throw new Error('Missing receipt amount')
      const start = text.textContent.indexOf('.')
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + 1)
      return range.getBoundingClientRect().left
    }))
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeLessThan(0.5)
  })
}
