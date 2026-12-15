import { expect, type Page, test } from '@playwright/test'

async function frame(page: Page) {
  await expect(page.locator('.workspace-head h1')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return page.evaluate(() => {
    const head = document.querySelector('.workspace-head')
    const title = head?.querySelector('h1')
    const action = head?.querySelector('a')
    const content = document.querySelector('.dashboard-overview, .booking-layout')
    if (!head || !title || !action || !content) throw new Error('Workspace elements missing')
    const { x, y, width } = head.getBoundingClientRect()
    const text = title.getBoundingClientRect()
    const link = action.getBoundingClientRect()
    return {
      x, y, width, left: content.getBoundingClientRect().left,
      gap: content.getBoundingClientRect().top - head.getBoundingClientRect().bottom,
      font: getComputedStyle(title).fontFamily, size: getComputedStyle(title).fontSize,
      aligned: Math.abs(text.y + text.height / 2 - link.y - link.height / 2) < 1 && text.right < link.left,
      spill: document.documentElement.scrollWidth - innerWidth,
    }
  })
}

for (const [width, height] of [[375, 812], [390, 844], [1440, 900]]) {
  test(`dashboard frame, fixture and controls stay aligned through booking at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/dashboard')
    await expect(page.locator('.week')).toBeVisible()
    const original = await frame(page)
    expect(original.font).toContain('DM Sans Variable')
    for (const path of ['/games/new', '/demo', '/demo/returns']) {
      await page.goto(path)
      if (path === '/games/new') {
        await page.getByRole('textbox', { name: 'Venue' }).fill('Clissold Park')
        await page.getByRole('radio', { name: '108.00' }).check()
        if (width > 900) {
          await expect(page.locator('.fixture strong')).toHaveText('Clissold Park')
          await expect(page.locator('.fixture .captain-rates dd')).toHaveText(['10.80', '12.00', '13.50'])
        }
        await page.getByRole('button', { name: 'Review invitation' }).click()
        await expect(page.locator('.booking h1')).toBeFocused()
        await expect(page.locator('.fixture')).toContainText('108.00 test CKB total')
      }
      await expect(page.locator('.fixture-mode')).toHaveText('Demo')
      const current = await frame(page)
      expect(current).toMatchObject({ ...original, aligned: true, spill: 0 })
      await expect(page.locator('aside.rail')).toBeVisible({ visible: width > 900 })
      await expect(page.getByRole('link', { name: 'Dashboard' }).locator('svg')).toBeVisible()
      await expect(page.locator('.workspace .lucide')).toHaveCount(0)
      const [sheet, card] = await Promise.all([page.locator('.sheet').boundingBox(), page.locator('.fixture').boundingBox()])
      if (!sheet || !card) throw new Error('Missing booking or game detail panel')
      if (width > 900) {
        expect(sheet.y).toBeCloseTo(card.y)
        expect(sheet.height).toBeCloseTo(card.height)
      } else {
        expect(sheet.width).toBeCloseTo(card.width)
        expect(sheet.y - card.y - card.height).toBeCloseTo(16)
      }
      const amount = page.locator('.options b, .ledger dd, .captain-rates dd').first()
      await expect(amount).toHaveCSS('font-family', /Inter Variable/)
      await expect(amount).toHaveCSS('font-variant-numeric', /tabular-nums/)
    }
  })
}

for (const [width, height] of [[375, 812], [1440, 900]]) {
  test(`public pages keep the single-line campaign header at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    for (const path of ['/', '/missing-game']) {
      await page.goto(path)
      const header = page.getByRole('banner')
      await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /DM Sans Variable/)
      const links = header.getByRole('link')
      await expect(links).toHaveCount(2)
      await page.evaluate(() => document.fonts.ready)
      const [home, other] = await links.evaluateAll((items) => items.map((item) => {
        const rect = item.getBoundingClientRect()
        return { right: rect.right, left: rect.left, height: rect.height, centre: rect.top + rect.height / 2 }
      }))
      expect(home.right).toBeLessThan(other.left)
      expect(Math.abs(home.centre - other.centre)).toBeLessThan(1)
      expect(Math.min(home.height, other.height)).toBeGreaterThanOrEqual(44)
      expect(await header.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    }
  })
}

test('slow and missing invitations keep the workspace navigation available', async ({ page }) => {
  const id = '0'.repeat(48)
  const pause = Promise.withResolvers<void>()
  await page.setViewportSize({ width: 320, height: 740 })
  await page.route(`**/api/games/${id}`, async route => {
    await pause.promise
    await route.continue()
  })
  await page.goto(`/join/${id}`)
  try {
    await expect(page.getByRole('status')).toContainText('Loading your invitation')
    await expect(page.locator('.return-home svg')).toBeVisible()
    await page.getByRole('button', { name: 'Open sidebar' }).click()
    const active = page.getByRole('dialog', { name: 'Sidebar' }).locator('[aria-current=page]')
    await expect(active).toHaveText('My games')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeFocused()
  } finally {
    pause.resolve()
  }
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Ask the captain for a new link')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.locator('.money')).toBeVisible()
})

test('workspace controls become available as soon as their handlers are ready', async ({ page }) => {
  const scripts = Promise.withResolvers<void>()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(/\.js(\?.*)?$/, async route => {
    await scripts.promise
    await route.continue()
  })
  await page.goto('/dashboard', { waitUntil: 'commit' })
  const open = page.getByRole('button', { name: 'Open sidebar' })
  const search = page.getByRole('button', { name: 'Search games' })
  const join = page.getByRole('button', { name: 'Join game' })
  try {
    await expect(open).toBeDisabled()
    await expect(search).toBeDisabled()
    await expect(join).toBeDisabled()
    await expect(page.getByRole('link', { name: 'New game' })).toHaveAttribute('href', '/games/new')
  } finally {
    scripts.resolve()
  }
  await open.click()
  await expect(page.getByRole('dialog', { name: 'Sidebar' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toBeEnabled()
  await expect(join).toBeEnabled()
})
