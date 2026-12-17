import { expect, type Page, test } from '@playwright/test'

const phone = { viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' as const }

async function publish(captain: Page, seed: 'nine' | 'eight' | 'empty') {
  await captain.goto('/')
  await captain.locator('.directory .create-game').click()
  await captain.locator('[name=venue]').fill('Albert Park')
  await expect(captain.locator('[name=seed] option')).toHaveText([
    'Invite my team · 0 samples', 'Try late joins · 8 samples', 'Quick finish · 9 samples',
  ])
  await captain.locator('[name=seed]').selectOption(seed)
  const count = { empty: 0, eight: 8, nine: 9 }[seed]
  const places = `${count} samples · ${10 - count} ${count === 9 ? 'place' : 'places'} left · You’re organising only.`
  await captain.getByRole('button', { name: 'Review invitation' }).click()
  await expect(captain.locator('.fixture strong')).toHaveText('Albert Park')
  await expect(captain.locator('.places-left')).toHaveText(places)
  if (count) await expect(captain.locator('.roster')).toContainText(`${count} of 10 listed`)
  await captain.getByRole('button', { name: 'Publish invitation' }).click()
  await expect(captain).toHaveURL(/\/games\/[\da-f]{48}$/)
  await expect(captain.locator('.places-left')).toHaveText(places)
  const link = captain.getByRole('textbox', { name: 'Invitation link' })
  await expect(link).toHaveValue(/\/join\/[\da-f]{48}$/)
  return link.inputValue()
}

async function close(captain: Page) {
  await captain.getByRole('button', { name: 'Refresh' }).click()
  await expect(captain.locator('h1')).toHaveText('Ready to book.')
  await captain.getByRole('button', { name: 'Close now' }).click()
  await captain.getByRole('button', { name: 'Confirm booking' }).click()
  await expect(captain.locator('h1')).toHaveText('Demo booking complete.')
}

function row(page: Page, label: string) {
  return page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd')
}

test('captain and player can return to the same booking and see distinct receipts', async ({ page, browser }) => {
  const invite = await publish(page, 'nine')
  const player = await browser.newPage(phone)
  try {
    await player.goto(invite)
    await player.locator('.options label').filter({ hasText: '8.00' }).click()
    await player.getByRole('button', { name: 'Join for up to 8.00 test CKB' }).click()
    await expect(player.locator('h1')).toHaveText('You’re on the list.')
    await expect(row(player, 'Held for you')).toHaveText('8.00')
    await close(page)
    await expect(row(page, 'Venue keeps')).toHaveText('72.00')
    await player.getByRole('link', { name: 'Dashboard' }).click()
    await expect(row(player, 'Paid')).toHaveText('7.20')
    await player.getByRole('link', { name: 'View receipts' }).click()
    await expect(player.locator('h1')).toHaveText('Receipts')
    await player.getByRole('region', { name: 'Game records' }).getByRole('link', { name: /Albert Park/ }).click()
    await expect(player).toHaveURL(invite.replace('/join/', '/receipts/'))
    await expect(row(player, 'Released without charge')).toHaveText('0.80')
    await expect(row(player, 'Paid')).toHaveText('7.20')
    await expect(player.getByRole('link', { name: 'Add to calendar' })).toHaveAttribute('download', 'quorate-demo.ics')
    const receipt = player.getByRole('link', { name: 'Download receipt' })
    await expect(receipt).toHaveAttribute('download', 'quorate-receipt.csv')
    await expect(receipt).toHaveAccessibleDescription('The CSV includes your private limit.')
    const csv = decodeURIComponent(await receipt.getAttribute('href') ?? '')
    expect(csv).toContain('Paid,7.20')
    expect(csv).toContain('Your private limit,8.00')
    await page.goto(player.url())
    await expect(page.locator('h1')).toHaveText('No receipt found.')
    await expect(page.getByRole('link', { name: 'Download receipt' })).toHaveCount(0)
    await page.getByRole('main').getByRole('link', { name: 'Dashboard' }).click()
    await page.getByRole('link', { name: 'My games' }).click()
    await expect(page.locator('h1')).toHaveText('My games')
    await page.getByRole('region', { name: 'Game records' }).getByRole('link', { name: /Albert Park/ }).click()
    await expect(row(page, 'Venue keeps')).toHaveText('72.00')
  } finally {
    await player.close()
  }
})

test('two late joins reduce the share and the receipt distinguishes owed from received', async ({ page, browser }) => {
  const invite = await publish(page, 'eight')
  await close(page)
  const ninth = await browser.newPage(phone)
  const tenth = await browser.newPage({ ...phone, viewport: { width: 390, height: 844 } })
  try {
    await ninth.goto(invite)
    await ninth.getByRole('button', { name: 'Join for 8.00 test CKB' }).click()
    await ninth.getByRole('link', { name: 'View receipt' }).click()
    await expect(row(ninth, 'Paid')).toHaveText('8.00')
    await tenth.goto(invite)
    await tenth.getByRole('button', { name: 'Join for 7.20 test CKB' }).click()
    await expect(tenth.locator('h1')).toHaveText('Your place is booked.')
    await ninth.reload()
    await expect(row(ninth, 'Owed to you')).toHaveText('0.80')
    await expect(row(ninth, 'Received back')).toHaveText('0.00')
    await ninth.getByRole('button', { name: 'Simulate receiving 0.80 test CKB' }).click()
    await expect(row(ninth, 'Received back')).toHaveText('0.80')
    await expect(row(ninth, 'Owed to you')).toHaveCount(0)
    await page.reload()
    await expect(row(page, 'Refunds owed')).toHaveText('14.40')
    await page.getByRole('button', { name: 'Simulate all refunds' }).click()
    await expect(row(page, 'Refunds received by players')).toHaveText('15.20')
    await expect(row(page, 'Total collected')).toHaveText('87.20')
    await expect(row(page, 'Venue keeps')).toHaveText('72.00')
  } finally {
    await Promise.all([ninth.close(), tenth.close()])
  }
})

test('a player can edit, withdraw, rejoin and verify a full release when the game falls through', async ({ page, browser }) => {
  const invite = await publish(page, 'empty')
  const player = await browser.newPage(phone)
  try {
    await player.goto(new URL('/dashboard', invite).href)
    await player.getByRole('button', { name: 'Join game' }).click()
    const input = player.getByPlaceholder('Invitation link')
    await input.fill(invite)
    await input.press('Enter')
    await expect(player).toHaveURL(invite)
    await player.getByRole('button', { name: /Join for up to/ }).click()
    await player.getByRole('button', { name: 'Edit limit' }).click()
    await player.locator('.options label').filter({ hasText: '9.00' }).click()
    await player.getByRole('button', { name: 'Save limit' }).click()
    await expect(row(player, 'Held for you')).toHaveText('9.00')
    await player.getByRole('button', { name: 'Leave game' }).click()
    await player.getByRole('button', { name: /Leave and release 9.00/ }).click()
    await expect(player.getByText(/You left the game/)).toBeVisible()
    await player.getByRole('button', { name: /Join for up to/ }).click()
    await expect(row(player, 'Held for you')).toHaveText('7.20')
    await page.reload()
    await page.getByRole('button', { name: 'Close now' }).click()
    await page.getByRole('button', { name: 'Close without booking' }).click()
    await expect(row(page, 'Venue received')).toHaveText('0.00')
    await player.getByRole('link', { name: 'View receipt' }).click()
    await expect(row(player, 'Released without charge')).toHaveText('7.20')
    await expect(row(player, 'Paid')).toHaveText('0.00')
    await expect(player.getByRole('link', { name: 'Add to calendar' })).toHaveCount(0)
  } finally {
    await player.close()
  }
})

test('a cancelled invitation releases the hold without creating a refund', async ({ page, browser }) => {
  const url = await publish(page, 'empty')
  const player = await browser.newPage(phone)
  try {
    await player.goto(url)
    await player.getByRole('button', { name: /Join for up to/ }).click()
    await expect(row(player, 'Held for you')).toHaveText('7.20')
    await page.reload()
    await expect(page.locator('.roster')).toContainText('1 of 10 interested')
    await page.getByRole('button', { name: 'Cancel game' }).click()
    await page.getByRole('button', { name: 'Keep invitation open' }).press('Enter')
    await expect(page.getByRole('button', { name: 'Cancel game' })).toBeFocused()
    await page.getByRole('button', { name: 'Cancel game' }).press('Enter')
    await page.getByRole('button', { name: 'Confirm cancellation' }).press('Enter')
    await expect(page.locator('h1')).toHaveText('Game cancelled.')
    await expect(page.locator('h1')).toBeFocused()
    await expect(row(page, 'Venue received')).toHaveText('0.00')
    await player.reload()
    await expect(player.locator('h1')).toHaveText('The game was cancelled.')
    await player.getByRole('link', { name: 'View receipt' }).click()
    await expect(row(player, 'Released without charge')).toHaveText('7.20')
    await expect(row(player, 'Paid')).toHaveText('0.00')
    await expect(player.getByRole('button', { name: /Simulate receiving / })).toHaveCount(0)
    await player.getByRole('button', { name: 'Open sidebar' }).click()
    await player.getByRole('link', { name: 'Refunds' }).click()
    await expect(player.getByText('No refunds yet')).toBeVisible()
  } finally {
    await player.close()
  }
})

test('nine interested can leave the ninth without a place or a charge', async ({ page, browser }) => {
  const invite = await publish(page, 'eight')
  const player = await browser.newPage(phone)
  try {
    await player.goto(invite)
    await expect(player.locator('.player-view')).toContainText('Splitting the fee between 9 would cost 8.00 test CKB each.')
    await expect(player.locator('.places-left')).toHaveText('8 samples · 2 places left')
    const decision = player.locator('.player-view [aria-live=polite]')
    await expect(decision).toContainText(/Held on joining · 7.20.*Paid now · 0.00.*If joining closes now, you get no place/)
    await expect(player.locator('.player-view')).toContainText('Teammates don’t see your limit. Return in this browser.')
    await player.getByRole('radio', { name: /9\.00/ }).check()
    await expect(decision).toContainText(/Held on joining · 9.00.*Paid now · 0.00.*unused hold/)
    await expect(decision).not.toContainText('no place')
    await player.getByRole('radio', { name: /7\.20/ }).check()
    await expect(player.locator('.player-view')).toContainText('8 can book without you. You need 10 players to qualify.')
    const join = player.getByRole('button', { name: /Join for up to 7\.20/ })
    await expect(join).toBeInViewport({ ratio: 1 })
    await join.click()
    const result = player.locator('.player-view [role=status]')
    await expect(result).toContainText('1 interested · 8 samples. 8 can book at 9.00 test CKB each.')
    await expect(result).toContainText('Your 7.20 limit needs 10 players.')
    await expect(result).toContainText('you get no place')
    await expect(row(player, 'Held for you')).toHaveText('7.20')
    await page.reload()
    await expect(page.locator('.captain')).toContainText('leave 1 player without a place')
    await expect(page.locator('.captain')).not.toContainText('7.20')
    await close(page)
    await player.reload()
    await expect(player.locator('.player-view')).toContainText('You didn’t get a place.')
    await player.getByRole('link', { name: 'View receipt' }).click()
    await expect(row(player, 'Paid')).toHaveText('0.00')
    await expect(row(player, 'Released without charge')).toHaveText('7.20')
    await expect(row(player, 'Owed to you')).toHaveCount(0)
  } finally {
    await player.close()
  }
})
