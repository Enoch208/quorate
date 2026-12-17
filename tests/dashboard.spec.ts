import { webOrigin } from './web-origin'
import { expect, test } from '@playwright/test'

test('dashboard keeps examples separate, navigates the week and opens each section', async ({ page }) => {
  await page.goto('/home')
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByText('Demo · Walkthrough')).toBeVisible()
  await expect(page.locator('.highlight-game')).toContainText('Only shared games count towards your totals.')
  await expect(page.locator('.money dd')).toHaveText(['0.00', '0.00', '0.00', '0.00'])
  const today = page.locator('[aria-current=date]')
  await expect(today).toBeVisible()
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect(today).toHaveCount(0)
  await page.getByRole('button', { name: 'Today' }).click()
  await expect(today).toHaveAttribute('aria-pressed', 'true')
  const nav = page.getByRole('navigation', { name: 'Dashboard' })
  for (const name of ['Receipts', 'Refunds', 'My games', 'Overview']) {
    await nav.getByRole('link', { name }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
  }
  await page.getByRole('button', { name: 'Join game' }).click()
  await page.getByPlaceholder('Invitation link').fill('https://example.org/join/123')
  await page.getByRole('button', { name: 'Open invitation' }).click()
  await expect(page.getByText(/Use a Quorate invitation/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Join game' })).toBeFocused()
})

test('dashboard works at phone, tablet and desktop widths with an accessible drawer and search', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page.locator('.week')).toBeVisible()
  for (const width of [320, 375, 390, 768, 900, 901, 1024, 1440, 1800]) {
    await page.setViewportSize({ width, height: 844 })
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    const header = await page.locator('.workspace-head').boundingBox()
    expect(header?.height).toBeLessThanOrEqual(53)
    await expect(page.locator('aside.rail')).toBeVisible({ visible: width > 900 })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  const drawer = page.getByRole('dialog', { name: 'Sidebar' })
  await drawer.getByRole('link', { name: 'Receipts' }).click()
  await expect(drawer).toBeHidden()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Receipts')
  await page.getByRole('button', { name: 'Search games' }).click()
  const input = page.getByRole('searchbox')
  await expect(input).toBeFocused()
  await expect(input).toHaveCSS('outline-style', 'none')
  await input.fill('create')
  await input.press('Enter')
  await expect(page).toHaveURL(/\/games\/new$/)
})

test('money and refunds show personal amounts apart from team totals and respond to changes', async ({ page, request }) => {
  const headers = { Origin: webOrigin }
  const response = await page.request.post('/api/games', {
    headers,
    data: {
      venue: 'Clissold Park', startsAt: '2099-07-21T18:00:00Z', deadline: '2099-07-21T16:00:00Z',
      total: '72.00', seed: 'eight',
    },
  })
  const { id } = await response.json()
  const url = `/api/games/${id}`
  expect((await page.request.post(url, { headers, data: { action: 'close' } })).ok()).toBeTruthy()
  expect((await page.request.post(url, { headers, data: { action: 'join', limit: '8.00' } })).ok()).toBeTruthy()
  expect((await request.post(url, { headers, data: { action: 'join', limit: '7.20' } })).ok()).toBeTruthy()
  await page.goto('/dashboard')
  await expect(page.locator('.money dd')).toHaveText(['0.00', '8.00', '0.80', '0.00'])
  const sidebar = page.getByRole('navigation', { name: 'Dashboard' })
  await sidebar.getByRole('link', { name: 'Refunds' }).click()
  await expect(page.locator('h1')).toHaveText('Refunds')
  await expect(page.locator('.game-row')).toContainText('15.20 due')
  await expect(page.locator('.record-status')).toHaveText('Team')
  await page.getByRole('combobox').selectOption('Received')
  await expect(page.getByText('No results')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('searchbox').fill('unknown venue')
  await expect(page.getByText('No results')).toBeVisible()
  await sidebar.getByRole('link', { name: 'Receipts' }).click()
  await expect(page.locator('h1')).toHaveText('Receipts')
  await expect(page.locator('.record-status')).toHaveText('0.80 owed')
  await page.getByRole('link', { name: /Clissold Park/ }).click()
  await page.getByRole('button', { name: 'Simulate receiving 0.80 test CKB' }).click()
  await expect(page.locator('h1')).toContainText('You received')
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await expect(page.locator('.money dd')).toHaveText(['0.00', '8.00', '0.00', '0.80'])
})

test('overview aligns the schedule with the sidebar and keeps phone ledger amounts level', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page.locator('.no-fixtures')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [[1024, 768], [1280, 800], [1440, 900], [1796, 1046]]) {
    await page.setViewportSize({ width, height })
    const bounds = await page.evaluate(() => {
      function rect(selector: string) {
        const node = document.querySelector(selector)
        if (!node) throw new Error(`Missing ${selector}`)
        return node.getBoundingClientRect()
      }
      const bottom = rect('.week-view').bottom
      return {
        inset: innerHeight - bottom,
        difference: Math.abs(rect('aside .workspace-info').bottom - bottom),
        extraScroll: document.documentElement.scrollHeight - innerHeight,
        icon: rect('aside nav svg').width,
      }
    })
    expect(bounds.inset).toBeGreaterThanOrEqual(24)
    expect(bounds.inset).toBeLessThanOrEqual(65)
    expect(bounds.difference).toBeLessThan(2)
    expect(bounds.extraScroll).toBeLessThanOrEqual(1)
    expect(bounds.icon).toBeGreaterThanOrEqual(24)
  }
  for (const [width, height] of [[320, 740], [375, 812], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const rows = await page.locator('.money dd').evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
    expect(rows[0]).toBeCloseTo(rows[1], 0)
    expect(rows[2]).toBeCloseTo(rows[3], 0)
    const gap = await page.locator('.week-view').evaluate(node => document.body.scrollHeight - node.getBoundingClientRect().bottom - scrollY)
    expect(gap).toBeCloseTo(26, 0)
  }
})

test('choosing a day keeps the date controls still when the number of fixtures changes', async ({ page }) => {
  await page.setViewportSize({ width: 1796, height: 1046 })
  await page.clock.setFixedTime(new Date('2099-07-20T10:00:00Z'))
  for (const date of ['21', '22', '23']) {
    const response = await page.request.post('/api/games', {
      headers: { Origin: webOrigin },
      data: {
        venue: 'Riverside', seed: 'empty', total: '72.00',
        startsAt: `2099-07-${date}T18:00:00Z`, deadline: `2099-07-${date}T16:00:00Z`,
      },
    })
    expect(response.ok()).toBeTruthy()
  }
  await page.goto('/dashboard')
  const fixtures = page.locator('.week .game-row')
  await expect(fixtures).toHaveCount(3)
  await page.evaluate(() => document.fonts.ready)
  const dates = page.locator('.week-days')
  const top = () => dates.evaluate(node => node.getBoundingClientRect().top + scrollY)
  const original = await top()
  await dates.locator('[data-event=true]').first().click()
  await expect(fixtures).toHaveCount(1)
  expect(await top()).toBeCloseTo(original, 0)
  await dates.locator('[data-event=false]').first().click()
  await expect(page.locator('.no-fixtures')).toBeVisible()
  expect(await top()).toBeCloseTo(original, 0)
})

test('a completed refund walkthrough stays in this tab and out of shared records', async ({ page }) => {
  await page.goto('/demo/returns')
  await page.getByRole('button', { name: /Add two players/ }).click()
  await page.getByRole('button', { name: 'Simulate all eight refunds' }).click()
  await expect(page.locator('.ledger')).toContainText('You received1.80')
  await expect(page.locator('.sheet')).toContainText('Walkthrough progress stays in this tab.')
  await page.getByRole('link', { name: 'View shared game refunds' }).click()
  await expect(page.getByRole('heading', { name: 'No refunds yet' })).toBeVisible()
  await expect(page.locator('.records-empty')).toContainText('Riverside is a walkthrough.')
  await expect(page.getByRole('link', { name: 'Create a shared game' })).toHaveAttribute('href', '/games/new')
  await page.getByRole('link', { name: 'Return to the example' }).click()
  await expect(page.locator('.ledger')).toContainText('You received1.80')
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(page.locator('.money dd')).toHaveText(['0.00', '0.00', '0.00', '0.00'])
})
