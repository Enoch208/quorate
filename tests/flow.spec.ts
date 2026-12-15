import { expect, type Page, test } from '@playwright/test'

const venue = 'Haggerston Park'
const main = (page: Page) => page.getByRole('main')
const fixture = (page: Page) => main(page).getByRole('region', { name: 'Game records' })
  .getByRole('link', { name: new RegExp(venue) })

function amount(page: Page, label: string) {
  return main(page).locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).getByRole('definition')
}

async function dashboard(page: Page, destination: 'My games' | 'Refunds' | 'Overview') {
  if (destination === 'Overview') {
    await main(page).getByRole('link', { name: 'Dashboard', exact: true }).click()
  } else {
    const drawer = main(page).getByRole('button', { name: 'Open sidebar' })
    if (await drawer.isVisible()) await drawer.click()
    await page.getByRole('navigation', { name: 'Dashboard' }).getByRole('link', { name: destination }).click()
  }
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(destination)
}

test('dashboard links reconcile a player’s hold, release and refund when the captain joins late', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/dashboard')
  const captain = main(page)
  await captain.getByRole('link', { name: 'New game' }).click()
  await captain.getByRole('textbox', { name: 'Venue' }).fill(venue)
  await captain.getByLabel('Kick-off', { exact: true }).fill('2099-07-21T19:00')
  await captain.getByRole('radio', { name: '108.00' }).check()
  await captain.getByRole('combobox', { name: 'Starting group' }).selectOption('eight')
  await captain.getByRole('button', { name: 'Review invitation' }).click()
  await expect(captain.getByRole('region', { name: 'Game details' })).toContainText('108.00 test CKB total')
  await captain.getByRole('button', { name: 'Publish invitation' }).click()
  const field = captain.getByRole('textbox', { name: 'Invitation link' })
  await expect(field).toHaveValue(/\/join\/[a-f0-9]{48}$/)
  const invitation = await field.inputValue()
  const player = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  const phone = main(player)
  try {
    await player.goto(new URL('/dashboard', invitation).href)
    await phone.getByRole('button', { name: 'Join game' }).click()
    const join = player.getByRole('dialog', { name: 'Join a game' })
    await join.getByRole('textbox', { name: /invitation link/ }).fill(invitation)
    await join.getByRole('button', { name: 'Open invitation' }).click()
    await expect(player).toHaveURL(invitation)
    await phone.getByRole('radio', { name: /13\.50/ }).check()
    await phone.getByRole('button', { name: 'Join for up to 13.50 test CKB' }).click()
    await expect(amount(player, 'Held for you')).toHaveText('13.50')

    await dashboard(page, 'My games')
    await expect(fixture(page)).toContainText('9 of 10 players')
    await fixture(page).click()
    await captain.getByRole('button', { name: 'Close now' }).click()
    await captain.getByRole('button', { name: 'Confirm booking' }).click()
    await expect(amount(page, 'Venue keeps')).toHaveText('108.00')
    await captain.getByRole('link', { name: 'Join as a player' }).click()
    await captain.getByRole('button', { name: 'Join for 10.80 test CKB' }).click()
    await captain.getByRole('link', { name: 'View receipt' }).click()
    await expect(amount(page, 'Paid')).toHaveText('10.80')
    await expect(amount(page, 'Still owed to you')).toHaveCount(0)

    await dashboard(player, 'Refunds')
    await expect(fixture(player)).toContainText('1.20 due · 0.00 received')
    await expect(fixture(player)).toContainText('Personal')
    await fixture(player).click()
    await expect(player).toHaveURL(invitation.replace('/join/', '/receipts/'))
    await expect(amount(player, 'Released without charge')).toHaveText('1.50')
    await expect(amount(player, 'Paid')).toHaveText('12.00')
    await expect(amount(player, 'Your current share')).toHaveText('10.80')
    await expect(amount(player, 'Still owed to you')).toHaveText('1.20')
    await expect(amount(player, 'Received back')).toHaveText('0.00')

    await dashboard(page, 'Refunds')
    await expect(fixture(page)).toContainText('10.80 due · 0.00 received')
    await expect(fixture(page)).toContainText('Team')
    await fixture(page).click()
    await captain.getByRole('button', { name: 'Simulate all refunds' }).click()
    await expect(amount(page, 'Total collected')).toHaveText('118.80')
    await expect(amount(page, 'Refunds received by players')).toHaveText('10.80')
    await expect(amount(page, 'Venue keeps')).toHaveText('108.00')

    await dashboard(player, 'Overview')
    await expect(amount(player, 'Refunds due')).toHaveText('0.00')
    await expect(amount(player, 'Received back')).toHaveText('1.20')
    await phone.getByRole('link', { name: 'View receipts' }).click()
    await expect(fixture(player)).toContainText('1.20 received')
    await fixture(player).click()
    await expect(amount(player, 'Received back')).toHaveText('1.20')
    await expect(amount(player, 'Still owed to you')).toHaveCount(0)
    await expect(phone.getByRole('button', { name: /Receive 1\.20/ })).toHaveCount(0)
    const exportLink = phone.getByRole('link', { name: 'Download receipt' })
    const receipt = decodeURIComponent(await exportLink.getAttribute('href') ?? '')
    expect(receipt).toContain('Released without charge,1.50')
    expect(receipt).toContain('Received back,1.20')
    expect(receipt).toContain('Venue kept,108.00')
    expect(receipt).not.toContain('Still owed to you')
  } finally {
    await player.close()
  }
})
