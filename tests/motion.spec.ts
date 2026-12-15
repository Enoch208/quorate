import { expect, test, type Page } from '@playwright/test'

async function move(page: Page, selector: string, top: number) {
  await page.locator(selector).evaluate((node, offset) => {
    window.scrollBy({ top: node.getBoundingClientRect().top - offset, behavior: 'instant' })
    return new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  }, top)
}

for (const width of [390, 1280]) {
  test(`scroll drives artwork both ways at ${width}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Pause animation' })).toBeAttached()
    await page.evaluate(() => document.fonts.ready)
    const title = page.locator('#headline')
    const original = await title.evaluate((n) => getComputedStyle(n).scale)
    await move(page, '.stage', -186)
    expect(await title.evaluate((n) => getComputedStyle(n).scale)).not.toBe(original)
    await page.screenshot({ path: test.info().outputPath('moving-hero.png') })
    await move(page, '.split', 635)
    await page.screenshot({ path: test.info().outputPath('traces.png') })
    for (const id of ['invite', 'limit', 'book', 'return']) {
      const scene = `#${id} canvas`
      const hash = () =>
        page.locator(scene).evaluate((node) => {
          if (!(node instanceof HTMLCanvasElement)) throw new Error('Missing canvas')
          const ctx = node.getContext('2d')
          if (!ctx?.getImageData(0, 0, 1, 1).data[3]) return null
          return node.toDataURL()
        })
      await move(page, scene, 532)
      await expect.poll(async () => !!(await hash())).toBeTruthy()
      const first = await hash()
      await move(page, scene, 174)
      expect((await hash()) === first).toBe(false)
      await page.screenshot({ path: test.info().outputPath(`${id}.png`) })
      await move(page, scene, 532)
      expect((await hash()) === first).toBe(true)
    }
    await move(page, '.sunset', 0)
    await expect(page.locator('.sunset>i').first()).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
    await page.screenshot({ path: test.info().outputPath('end.png') })
    await page.getByRole('button', { name: 'Pause animation' }).click()
    await move(page, '.stage', -186)
    expect(await title.evaluate((n) => getComputedStyle(n).scale)).toBe(original)
  })
}

test('invalid links offer a route home', async ({ page }) => {
  const response = await page.goto('/missing')
  expect(response?.status()).toBe(404)
  await page.getByRole('link', { name: 'Back to Quorate' }).click()
  await expect(page.locator('#headline')).toBeVisible()
})
