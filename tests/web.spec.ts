import { expect, type Page, test } from '@playwright/test'

async function checkLayout(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
  await expect(page.getByText(/no funds move/i)).toHaveCount(0)
  if (new URL(page.url()).pathname.startsWith('/demo')) {
    await expect(page.locator('.fixture').getByText('Demo', { exact: true })).toBeInViewport()
    const home = page.locator('.workspace').getByRole('link', { name: 'Quorate home' })
    await expect(home).toHaveCount(1)
    await expect(home).toBeInViewport()
    await expect(page.getByRole('link', { name: 'Dashboard' })).toBeInViewport()
    await expect(page.locator('.workspace-head h1')).toBeInViewport()
  } else {
    const header = page.getByRole('banner')
    await expect(header.getByRole('link', { name: 'Quorate home' })).toBeInViewport()
    await expect(header.getByRole('link')).toHaveCount(2)
    await expect(header).not.toContainText(/simulation|demo/i)
  }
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
    const stage = await campaign.boundingBox()
    expect(stage).toEqual({ x: 0, y: 0, width, height })
    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toHaveText('Book a pitch. Split the cost.')
    const lines = await title.evaluate((node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const rows = new Map<number, { left: number; right: number }>()
      for (const { top, left, right } of range.getClientRects()) {
        const row = rows.get(top)
        rows.set(top, { left: row?.left ?? left, right })
      }
      return Array.from(rows.values(), (row) => (row.left + row.right) / 2)
    })
    expect(lines).toHaveLength(2)
    for (const midpoint of lines) expect(midpoint).toBeCloseTo(width / 2, 0)
    await expect(campaign.getByRole('link', { name: 'Try as a player' })).toBeInViewport()
    const captain = campaign.getByRole('link', { name: 'Captain a game' })
    await expect(captain).toBeInViewport({ ratio: 1 })
    await expect(captain).toHaveAttribute('href', '/games/new')
    await expect(campaign.locator('.hero-copy').getByRole('link')).toHaveCount(2)
    await expect(campaign.getByText(/Simulation in test CKB|No wallet needed|Or play a real Fiber/i)).toHaveCount(0)
    await expect(campaign.getByRole('button', { name: /Watch demo/ })).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#game .currency-note')).toContainText('Try this simulation without a wallet.')
    await expect(campaign).toContainText(/private limit.*captain pays nothing upfront.*Nobody pays unless enough players/)
    await expect(page.getByRole('banner').getByRole('link', { name: 'Dashboard' })).toBeInViewport()
    await expect(page.locator('.campaign .sky')).toHaveCSS('background-image', /radial-gradient/)
    const film = campaign.locator('video.horizon')
    await expect(film).toHaveAttribute('poster', '/art/dawn.webp')
    await expect(film).toHaveJSProperty('paused', true)
    expect((await film.boundingBox())?.height).toBeCloseTo(height, 1)
    await expect(page.locator('.topbar .crest')).toHaveCSS('background-image', /repeating-conic-gradient/)
    await page.screenshot({ path: test.info().outputPath('home.png') })
    const mobile = width < 960
    const menu = mobile ? page.getByRole('dialog', { name: 'Menu' }) : page.locator('.demo-list')
    if (mobile) await page.getByRole('button', { name: 'Open menu' }).click()
    else await menu.locator('summary').press('Enter')
    const live = menu.getByRole('link', { name: 'Play on Fiber testnet' })
    await expect(live).toBeVisible()
    await expect(live).toHaveAttribute('href', 'https://live.usequorate.xyz')
    await expect(menu).not.toContainText(/simulation|no funds move/i)
    if (mobile) await page.getByRole('button', { name: 'Close menu' }).click()
    else {
      await expect(menu.getByRole('link', { name: 'Booking demo' })).toHaveAttribute('href', '/demo')
      await page.keyboard.press('Escape')
    }
    await campaign.getByRole('link', { name: 'Try as a player' }).click()
    await expect(page).toHaveURL(/\/demo$/)
    await checkLayout(page)
    await expect(page.getByRole('button', { name: /Join for up to/ })).toBeInViewport()
    await expect(page.getByRole('group', { name: 'What’s the most you’ll pay?' })).toBeVisible()
    await page.screenshot({
      path: test.info().outputPath('invitation.png'),
      fullPage: true,
      animations: 'disabled',
    })
    await page.getByRole('radio', { name: /8\.00/ }).check()
    await expect(page.locator('.fine[aria-live]')).toHaveText('We hold your private limit of 8.00 test CKB. The unused 0.80 is never charged.')
    await page.getByRole('button', { name: /Join for up to 8\.00/ }).click()
    await expect(page.getByRole('heading', { name: 'Demo booking complete.' })).toBeVisible()
    await expect(page.locator('.ledger')).toContainText('Your share7.20')
    await expect(page.locator('.ledger')).toContainText('Venue received72.00')
    await checkLayout(page)
    await page.screenshot({
      path: test.info().outputPath('receipt.png'),
      fullPage: true,
      animations: 'disabled',
    })
    await page.reload()
    await expect(page.locator('.ledger')).toContainText('Released from your limit0.80')
    await page.getByRole('button', { name: 'Start over' }).click()
    await expect(page.getByRole('radio', { name: /7\.20/ })).toBeChecked()
  })
}

test('the no-join case releases all holds', async ({ page }) => {
  await page.goto('/demo')
  await page.getByRole('button', { name: /without me/ }).click()
  await checkLayout(page)
  await expect(page.locator('.ledger')).toContainText('Released without charge77.40')
  await expect(page.locator('.ledger')).toContainText('Venue received0.00')
  await page.getByRole('button', { name: 'Try joining' }).click()
  await expect(page.getByRole('button', { name: /Join for up to/ })).toBeVisible()
})

test('money due is distinct from money received on the paid game', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.locator('header').getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await page.getByRole('link', { name: 'Refund demo' }).click()
  await expect(page).toHaveURL(/demo\/returns$/)
  await page.getByRole('button', { name: /Add two players/ }).click()
  await expect(page.getByRole('heading')).toHaveText('You’re owed 1.80 test CKB.')
  await expect(page.locator('.booking-content')).toContainText(/shared demo.*Simulate receiving.*private Fiber game.*claim your refund.*Live practice claims refunds automatically/)
  await expect(page.locator('.ledger')).toContainText('Owed to you1.80')
  await expect(page.locator('.ledger')).not.toContainText('You received')
  await expect(page.locator('.ledger')).toContainText('Owed to the first eight14.40')
  await expect(page.locator('.ledger')).toContainText('Venue will keep72.00')
  await checkLayout(page)
  await page.getByRole('button', { name: /Simulate all eight refunds/ }).click()
  await expect(page.getByRole('heading')).toHaveText('You received 1.80 test CKB.')
  await expect(page.locator('.ledger')).toContainText('You received1.80')
  await expect(page.locator('.ledger')).not.toContainText('Owed to you')
  await expect(page.locator('.ledger')).toContainText('Venue kept72.00')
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
  await page.locator('.demo-list').getByText('Refund demo').click()
  await expect(page).toHaveURL(/demo\/returns$/)
  await checkLayout(page)
  await page.screenshot({ path: test.info().outputPath('returns.png'), fullPage: true })
})

for (const width of [320, 768, 1024, 1280]) {
  test(`responsive screens at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await checkLayout(page)
    const h = await page.locator('#headline').boundingBox()
    expect(h?.width).toBeLessThan(width)
    if (width >= 1024) {
      for (const node of await page.locator('.directory nav>a,.directory .folder>button,.directory summary').all()) {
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
      await expect(page.locator('.fixture')).toContainText('Riverside five-a-side')
      await expect(page.locator('.places i')).toHaveCount(10)
    }
  })
}

test('keyboard can change the limit and confirm the simulated booking', async ({ page }) => {
  await page.goto('/demo')
  await page.getByRole('radio', { name: /7\.20/ }).press('ArrowRight')
  await expect(page.getByRole('radio', { name: /8\.00/ })).toBeChecked()
  await page.getByRole('button', { name: /Join for up to 8\.00/ }).press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page.locator('.ledger')).toContainText('Your share7.20')
})

test('search handles no results and keyboard dismissal', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('searchbox').fill('unlikely-missing-topic')
  await expect(page.getByRole('dialog')).toContainText('No matches')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('unavailable storage is disclosed and a booking can still run', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('Unavailable', 'SecurityError')
      },
    })
  })
  await page.goto('/demo')
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Storage unavailable')
  await page.getByRole('button', { name: /Join for up to/ }).click()
  await expect(page.locator('.ledger')).toContainText('Venue received72.00')
})

test('a saved receipt loads without showing a second join action', async ({ page }) => {
  await page.goto('/demo')
  await page.getByRole('button', { name: /Join for up to/ }).click()
  const scripts = Promise.withResolvers<void>()
  await page.route(/\.js(\?.*)?$/, async (route) => {
    await scripts.promise
    await route.continue()
  })
  await page.reload({ waitUntil: 'commit' })
  try {
    await expect(page.getByRole('status')).toHaveText('Loading your simulation…')
    await expect(page.getByRole('button', { name: /Join for up to/ })).toHaveCount(0)
  } finally {
    scripts.resolve()
  }
  await expect(page.locator('.ledger')).toContainText('Your share7.20')
})
