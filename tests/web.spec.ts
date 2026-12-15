import { expect, type Page, test } from '@playwright/test'

async function checkLayout(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
  await expect(
    page.getByText('Simulation · No funds move', { exact: true }).filter({ visible: true }).first(),
  ).toBeInViewport()
}

for (const [width, height] of [
  [375, 812],
  [390, 844],
  [1440, 900],
]) {
  test(`home, join and receipt at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await checkLayout(page)
    const campaign = page.locator('.campaign')
    const stage = await campaign.locator('.stage').boundingBox()
    expect(stage?.height).toBeCloseTo(Math.max(640, height - 200), 1)
    const title = await page.getByRole('heading', { level: 1 }).boundingBox()
    expect(title?.height).toBe(width === 1440 ? 192 : 96)
    expect((title?.x ?? 0) + (title?.width ?? 0) / 2).toBeCloseTo(width / 2, 0)
    await expect(campaign.getByRole('link')).toBeInViewport()
    const nav = await page.locator('header.topbar').boundingBox()
    expect(nav).toEqual({ x: 0, y: 0, width, height: 49 })
    await expect(page.locator('.stage .cat')).toHaveCSS('animation-play-state', 'paused')
    await expect(page.locator('.launch .crest')).toHaveCSS('background-image', /quorate.webp/)
    await page.screenshot({ path: test.info().outputPath('home.png') })
    if (width < 960) {
      await page.getByRole('button', { name: 'Open menu' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.getByRole('button', { name: 'Close menu' }).click()
    }
    await campaign.getByRole('link').click()
    await expect(page).toHaveURL(/\/demo$/)
    await checkLayout(page)
    await expect(page.getByRole('button', { name: /Join up to/ })).toBeInViewport()
    await page.screenshot({
      path: test.info().outputPath('invitation.png'),
      fullPage: true,
      animations: 'disabled',
    })
    await page.getByRole('radio', { name: /8\.00/ }).check()
    await page.getByRole('button', { name: /Join up to 8\.00/ }).click()
    await expect(page.getByRole('heading', { name: /playing Thursday/ })).toBeVisible()
    await expect(page.locator('.ledger')).toContainText('Your share7.20')
    await expect(page.locator('.ledger')).toContainText('Venue received72.00')
    await checkLayout(page)
    await page.screenshot({
      path: test.info().outputPath('receipt.png'),
      fullPage: true,
      animations: 'disabled',
    })
    await page.reload()
    await expect(page.locator('.ledger')).toContainText('Unused part of your limit0.80')
    await page.getByRole('button', { name: 'Start over' }).click()
    await expect(page.getByRole('radio', { name: /7\.20/ })).toBeChecked()
  })
}

test('the no-join case releases all holds', async ({ page }) => {
  await page.goto('/demo')
  await page.getByRole('button', { name: /without me/ }).click()
  await expect(page.locator('.ledger')).toContainText('Released before collection77.40')
  await expect(page.locator('.ledger')).toContainText('Venue received0.00')
  await page.getByRole('button', { name: 'Try joining' }).click()
  await expect(page.getByRole('button', { name: /Join up to/ })).toBeVisible()
})

test('money due is distinct from money received on the paid game', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/demo/returns')
  await page.getByRole('button', { name: /Admit two/ }).click()
  await expect(page.getByRole('heading')).toHaveText('1.80 due back.')
  await expect(page.locator('.ledger')).toContainText('Owed to all eight14.40')
  await checkLayout(page)
  await page.getByRole('button', { name: /Simulate eight/ }).click()
  await expect(page.getByRole('heading')).toHaveText('1.80 received.')
  await expect(page.locator('.ledger')).toContainText('Venue net after returns72.00')
  await checkLayout(page)
})

test('navigation works with keyboard and opens the linked answer', async ({ page }) => {
  await page.goto('/')
  const captains = page.getByRole('button', { name: 'For captains' })
  await captains.press('Enter')
  await expect(captains).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(captains).toHaveAttribute('aria-expanded', 'false')
  await page.locator('.announcement').click()
  await expect(page.locator('#game')).toBeInViewport()
  await page.getByRole('link', { name: 'Why can’t nine play?' }).click()
  await expect(page.locator('#short p')).toBeVisible()
})

test('the captain answer spans the phone and the mobile menu closes', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('button', { name: 'For captains' }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'If the game falls through' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  const answer = page.locator('#fallback p')
  await expect(answer).toBeInViewport()
  const bounds = await answer.boundingBox()
  expect(bounds?.width).toBeGreaterThanOrEqual(290)
  await checkLayout(page)
})

test('preview, search and header actions use the matching game', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Riverside', exact: true }).click()
  await expect(page.locator('.quote')).toContainText('8.00 test CKB')
  await page.getByRole('button', { name: '10 with you' }).click()
  await expect(page.locator('.quote')).toContainText('7.20 test CKB')
  await expect(page.locator('.quote')).toContainText('All ten')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('searchbox').fill('missing share')
  await page.getByRole('searchbox').press('Enter')
  await expect(page.locator('#captains p')).toBeInViewport()
  await page.locator('.demo-list summary').click()
  await page.locator('.demo-list').getByText('A paid game').click()
  await expect(page).toHaveURL(/demo\/returns$/)
  await checkLayout(page)
  await page.screenshot({ path: test.info().outputPath('returns.png'), fullPage: true })
})

test('animation can pause and resume without a layout change', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const piece = page.locator('.stage .roll')
  await expect(piece).toHaveCSS('animation-play-state', 'running')
  const before = await page.locator('.stage').boundingBox()
  await page.getByRole('button', { name: 'Pause animation' }).click()
  await expect(piece).toHaveCSS('animation-play-state', 'paused')
  await expect(page.locator('.rail')).toHaveCSS('animation-play-state', 'paused')
  await page.getByRole('button', { name: 'Play animation' }).click()
  await expect(piece).toHaveCSS('animation-play-state', 'running')
  expect((await page.locator('.stage').boundingBox())?.height).toBe(before?.height)
})

for (const width of [320, 768, 1024, 1280]) {
  test(`responsive screens at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await checkLayout(page)
    const h = await page.locator('#headline').boundingBox()
    expect(h?.width).toBeLessThan(width)
    if (width >= 1024) {
      for (const node of await page.locator('header nav>a,header .folder>button,header summary').all()) {
        expect(await node.evaluate((n) => n.scrollHeight)).toBeLessThanOrEqual(48)
        const lineHeight = await node.evaluate((n) => {
          const range = document.createRange()
          range.selectNodeContents(n.firstChild as Text)
          return range.getBoundingClientRect().height
        })
        expect(lineHeight).toBeLessThan(30)
      }
    }
    await page.screenshot({ path: test.info().outputPath('hero.png') })
    await page.locator('#game').screenshot({ path: test.info().outputPath('game.png') })
    await page.locator('#how').screenshot({ path: test.info().outputPath('how.png') })
    await page.locator('footer').screenshot({ path: test.info().outputPath('footer.png') })
    for (const path of ['/demo', '/demo/returns']) {
      await page.goto(path)
      await checkLayout(page)
      await expect(page.locator('.scenery img')).toHaveJSProperty('naturalWidth', 360)
    }
  })
}
