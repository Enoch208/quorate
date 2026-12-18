import { expect, test } from '@playwright/test'

test('search opens ready to type, supports arrows and restores keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 836 })
  await page.goto('/')
  const trigger = page.getByRole('button', { name: 'Search', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Site search' })
  const input = dialog.getByRole('searchbox')
  await expect(input).toBeFocused()
  await expect(input).toHaveCSS('outline-style', 'none')
  const form = dialog.locator('form')
  const focusedColour = await form.evaluate((el) => getComputedStyle(el).borderBottomColor)
  await input.press('ArrowDown')
  const result = dialog.getByRole('link', { name: 'Create a game' })
  await expect(result).toBeFocused()
  await expect(result).toHaveCSS('outline-style', 'solid')
  await expect(form).not.toHaveCSS('border-bottom-color', focusedColour)
  await result.press('ArrowUp')
  await expect(input).toBeFocused()
  await input.fill('refund')
  await input.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Control+k')
  await expect(input).toHaveValue('')
  await input.fill('my games')
  await input.press('Enter')
  await expect(page).toHaveURL(/\/dashboard\/games$/)
  await expect(page.getByText('No games yet')).toBeVisible()
})

test('phone menu hands off to search and a filtered answer', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await menu.getByRole('button', { name: 'Search' }).click()
  await expect(menu).toBeHidden()
  const input = page.getByRole('searchbox')
  await expect(input).toBeFocused()
  await input.fill('test ckb')
  await input.press('Enter')
  await expect(page.locator('#funds p')).toBeInViewport()
})

test('the hero fits the role buttons, film and scroll link on short phones', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [[320, 568], [320, 660], [375, 812], [390, 844], [540, 830], [540, 831]]) {
    await page.setViewportSize({ width, height })
    const roles = await page.locator('.hero-roles').boundingBox()
    const watch = await page.locator('.campaign .watch').boundingBox()
    const scroll = await page.locator('.campaign-tools a').boundingBox()
    expect(roles && watch && scroll && roles.y + roles.height + 12 <= watch.y &&
      watch.height >= 44 && watch.y + watch.height <= scroll.y && scroll.y + scroll.height <= height).toBe(true)
  }
})

for (const path of ['/', '/dashboard']) {
  test(`search distinguishes live practice from recorded games on ${path}`, async ({ page }) => {
    await page.goto(path)
    await page.getByRole('button', { name: /^Search/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Site search' })
    for (const term of ['live', 'real', 'testnet', 'CKB']) {
      await dialog.getByRole('searchbox').fill(term)
      await expect(dialog.getByRole('link', { name: 'Live Fiber practice game' })).toHaveAttribute('href', 'https://live.usequorate.xyz')
      await expect(dialog.getByRole('link', { name: 'Recorded Fiber runs' })).toHaveAttribute('href', '/evidence')
    }
  })
}
