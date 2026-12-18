import { expect, type Page, test } from '@playwright/test'
import type { Command, LiveGame, TestnetView } from '../apps/web/lib/testnet'

const slot = { venue: 'Riverside', startsAt: '2099-11-22T19:00:00Z', deadline: '2099-11-22T17:00:00Z', total: '72.00' }
const id = 'a'.repeat(48)
const route = '/dashboard/testnet'
const invitation = `${route}/${id}`
const game: LiveGame = {
  ...slot, id, version: 1, captain: false, count: 0, pendingCount: 0, price: null, nextPrice: null,
  state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
  canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
  held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
  totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
}

async function fixture(page: Page, current: LiveGame | null, actor: string | null = 'P03') {
  const view: TestnetView = { enabled: true, reason: null, actor, slot, canCreate: false, games: [], game: current }
  const commands: Command[] = []
  await page.route('**/api/testnet*', async request => {
    if (view.phone) expect(new URL(request.request().url()).search).toBe(`?id=${id}`)
    if (request.request().method() === 'POST') {
      const command: Command = request.request().postDataJSON()
      const profile = await request.request().headerValue('x-quorate-actor')
      expect(profile).toBe(command.action === 'login' || command.action === 'logout' ? null : view.actor)
      commands.push(command)
      if (command.action === 'login') view.actor = view.phone ? 'P10' : 'P01'
      if (command.action === 'logout') view.actor = null
      if (command.action === 'switch') {
        view.actor = command.role
        view.wallet = command.role === 'P10' ? 'interactive' : 'prepared'
        view.game = { ...game, canJoin: command.role !== 'V', captain: command.role === 'P01' }
      }
      if (command.action === 'offer') {
        const { venue, resource, startsAt, deadline, endsAt, timeZone } = command
        view.slot = {
          venue, startsAt, deadline, total: slot.total,
          inventory: { resource, timeZone, endsAt, mode: 'operator', practice: false },
        }
        view.offer = '1'.repeat(48)
      }
      if (command.action === 'create' || command.action === 'publish') {
        view.game = { ...game, captain: true, canCancel: true, canClose: true }
        if (command.action === 'publish' && view.slot?.inventory) {
          delete view.offer
          const expiresAt = new Date(Date.parse(view.slot.deadline) + 600_000).toISOString()
          view.game = {
            ...view.game, ...view.slot, canJoin: false, canClose: false,
            inventory: { ...view.slot.inventory, status: 'pending', canGrant: false, amendments: 0, expiresAt },
          }
        }
        view.canCreate = false
        view.games = [view.game]
      }
    }
    await request.fulfill({ json: view })
  })
  return { view, commands }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const afterPaint = (page: Page) => page.evaluate(() =>
  new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

test('test profile publishes a fixed offer, shares a clean URL and disconnects', async ({ page }) => {
  const { view, commands } = await fixture(page, null, null)
  view.canCreate = true
  await page.goto(route)
  const code = page.getByLabel('Access code')
  await expect(code).toHaveAttribute('type', 'password')
  await code.fill('sample-code')
  await code.press('Enter')
  await button(page, 'Publish testnet invitation').click()
  await expect(page).toHaveURL(invitation)
  const link = page.getByLabel('Testnet invitation link')
  await expect(link).toHaveValue(page.url())
  expect(page.url()).not.toContain('sample-code')
  await page.getByRole('link', { name: 'Testnet games' }).click()
  await page.getByRole('link', { name: /Riverside/ }).click()
  await button(page, 'Disconnect').click()
  await expect(code).toHaveValue('')
  expect(commands.map(c => c.action)).toEqual(['login', 'create', 'logout'])
})

test('review keeps the limit private, requires fresh consent and sends one hold request', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { view, commands } = await fixture(page, { ...game, count: 7 })
  await page.goto(invitation)
  await page.getByRole('radio', { name: /8\.00/ }).check()
  await button(page, 'Review hold').click()
  await expect(page.getByText(/routing fee of 0.00 test CKB/)).toBeVisible()
  view.game = { ...game, count: 8, version: 2 }
  await button(page, 'Refresh testnet').click()
  await expect(page.getByText('The game changed')).toBeVisible()
  expect(commands).toEqual([])
  await button(page, 'Go back').click()
  await button(page, 'Review hold').click()
  await button(page, 'Hold up to 8.00 test CKB').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0]).toEqual({ id, version: 2, action: 'join', limit: '8.00' })
  view.game = { ...game, version: 3, canJoin: false, canLeave: true, held: '8.00', limit: '8.00', status: 'Limit held' }
  view.reason = 'Payment service is offline.'
  await button(page, 'Refresh testnet').click()
  await button(page, 'Leave game').click()
  await button(page, 'Leave game').click()
  await expect.poll(() => commands.at(-1)?.action).toBe('leave')
})

test('late pair waits, venue reviews extra places, proof distinguishes due from received', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const booked: LiveGame = { ...game, count: 8, state: 'booked', price: '9.00', nextPrice: '8.00' }
  const { commands, view } = await fixture(page, booked)
  await page.goto(invitation)
  await button(page, 'Review queue').click()
  await button(page, 'Queue at 7.20 test CKB').click()
  await expect.poll(() => commands.at(-1)?.action).toBe('join')
  view.actor = 'V'
  view.game = { ...booked, state: 'admission-funded', canJoin: false, canConfirm: true, canReject: true, pendingCount: 2 }
  await page.reload()
  await button(page, 'Review extra places').click()
  await button(page, 'Confirm extra places').click()
  await expect.poll(() => commands.at(-1)?.action).toBe('confirm')
  const hash = `0x${'b'.repeat(64)}`
  view.actor = 'P02'
  view.game = {
    ...booked, count: 10, canJoin: false, price: '7.20', nextPrice: null, status: 'Refund due', limit: '9.00',
    paid: '9.00', owed: '1.80', canClaim: true, totals: { paid: '86.40', received: '0.00', owed: '14.40' },
    proofs: [{ kind: 'hold', amount: '7.20', status: 'Paid', sender: 'P02', receiver: 'V', hash, verifiedAt: slot.deadline, fee: '0.00' }],
  }
  await page.reload()
  await page.getByText('Payment details (1)').click()
  await expect(page.getByText(hash)).toBeVisible()
  await expect(page.getByText('Still owed to you')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await button(page, 'Claim 1.80 test CKB').click()
  await button(page, 'Request 1.80 test CKB').click()
  await expect.poll(() => commands.at(-1)?.action).toBe('claim')
  await expect(page.getByText('Still owed to you')).toBeVisible()
  view.game = { ...view.game, status: 'Refund received', canClaim: false, received: '1.80', owed: '0.00' }
  await button(page, 'Refresh testnet').click()
  await expect(page.getByRole('heading', { name: 'Refund received' })).toBeVisible()
  await expect(page.getByText('Still owed to you')).toHaveCount(0)
})

test('captain can close only after reviewing the current testnet price', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const current = { ...game, count: 8, captain: true, canClose: true, canCancel: true, price: '9.00' }
  const { commands, view } = await fixture(page, current, 'P01')
  view.reason = 'Payment service is offline.'
  await page.goto('/dashboard')
  await button(page, 'Join game').click()
  const url = new URL(invitation, page.url()).href
  await page.getByPlaceholder('Invitation link').fill(url)
  await button(page, 'Open invitation').click()
  await expect(button(page, 'Close joining')).toBeDisabled()
  await expect(button(page, 'Cancel game')).toBeEnabled()
  view.reason = null
  await button(page, 'Refresh testnet').click()
  await button(page, 'Close joining').click()
  await expect(page.getByText(/collect 9.00 test CKB/)).toBeVisible()
  expect(commands).toEqual([])
  await button(page, 'Close and collect').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0]).toEqual({ action: 'close', version: 1, id })
})

const calendar: NonNullable<LiveGame['inventory']> = {
  mode: 'operator', resource: 'North field', practice: false, timeZone: 'Europe/Paris',
  status: 'pending', expiresAt: '2099-11-22T17:10:00Z', endsAt: '2099-11-22T20:30:00Z',
  canGrant: true, amendments: 0,
}

test('only the venue can attest a calendar block, then confirm its original reference', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const offered = { ...game, inventory: calendar, canJoin: false, canReject: true }
  const { view, commands } = await fixture(page, offered, 'V')
  await page.goto(invitation)
  await expect(page.getByText('North field')).toBeVisible()
  await expect(page.getByText(/20:00.*21:30/)).toBeVisible()
  await expect(page.getByText(/all venue calendars until.*18:10/)).toBeVisible()
  const reference = page.getByLabel('Calendar reference')
  const grant = button(page, 'Grant exclusive slot')
  await reference.fill('Field-01')
  await grant.click()
  expect(commands).toEqual([])
  await page.getByRole('checkbox', { name: /I’ve blocked/ }).check()
  await reference.fill('Invalid!')
  await reference.press('Enter')
  await expect(reference).toHaveAttribute('aria-invalid', 'true')
  expect(commands).toEqual([])
  await reference.fill('  Field-01 ')
  await reference.press('Enter')
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0]).toEqual({ action: 'grant', attested: true, calendarReference: 'Field-01', version: 1, id })
  const inventory = { ...calendar, status: 'leased' as const, calendarReference: 'Field-01', canGrant: false }
  view.game = { ...offered, inventory, version: 2, state: 'funded', canConfirm: true }
  await button(page, 'Refresh testnet').click()
  await button(page, 'Review reservation').click()
  await expect(page.getByText('Field-01')).toBeVisible()
  await expect(page.getByText(/internal test reservation/)).toHaveCount(0)
  await button(page, 'Start calendar check').click()
  await expect.poll(() => commands.length).toBe(2)
  expect(commands[1]).toEqual({ action: 'confirm', version: 2, id })
  const review = { status: 'checking' as const, startedAt: '2099-11-22T16:00:00Z', request: 'a'.repeat(32) }
  view.game = { ...view.game, version: 3, canConfirm: false, canReject: false, inventory: { ...inventory, review } }
  await button(page, 'Refresh testnet').click()
  await expect(page.getByRole('heading', { name: 'Verify the reservation' })).toBeVisible()
  await expect(button(page, 'Decline')).toHaveCount(0)
  await button(page, 'No booking found').press('Enter')
  await expect(page.getByRole('heading', { name: 'Verify there is no booking' })).toBeFocused()
  await button(page, 'Record refunds due').click()
  expect(commands).toHaveLength(2)
  await button(page, 'Go back').click()
  const finalId = page.getByLabel('Final booking reference')
  await finalId.fill('Match-129')
  await button(page, 'Record booking').click()
  expect(commands).toHaveLength(2)
  await page.getByRole('checkbox', { name: /I checked the original entry/ }).check()
  await finalId.press('Enter')
  await expect.poll(() => commands.length).toBe(3)
  expect(commands[2]).toEqual({ action: 'confirm', version: 3, id,
    calendar: { request: review.request, hold: 'Field-01', booking: 'Match-129', attested: true } })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('practice calendar remains explicit before entry and does not open grants for a player', async ({ page }) => {
  const inventory = { ...calendar, practice: true, canGrant: false }
  const { view, commands } = await fixture(page, { ...game, inventory, canJoin: false })
  await page.goto(invitation)
  await expect(page.getByRole('heading', { name: 'Waiting for the venue' })).toBeVisible()
  await expect(page.getByText(/This game uses a practice calendar/)).toBeVisible()
  await expect(page.getByLabel('Calendar reference')).toHaveCount(0)
  await expect(page.getByRole('radio')).toHaveCount(0)
  view.game = { ...game, state: 'booked', canJoin: false, inventory: { ...inventory, status: 'booked' } }
  await button(page, 'Refresh testnet').click()
  await expect(page.getByText(/No real pitch was booked/)).toBeVisible()
  expect(commands).toEqual([])
})

test('interactive payment requires a separate wallet and verified evidence after returning', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { commands, view } = await fixture(page, { ...game, count: 9 }, 'P10')
  view.wallet = 'interactive'
  await page.goto(invitation)
  await button(page, 'Review hold').click()
  await expect(page.getByText(/prepared wallet/)).toHaveCount(0)
  const url = 'http://127.0.0.1:18540/#local-request'
  const walletRequest = { url, expiresAt: slot.deadline, amount: '7.20', index: 1, count: 1 }
  const pending = { ...game, count: 9, pendingCount: 1, canJoin: false, canLeave: true, limit: '7.20', status: 'Reserving your limit' }
  view.game = { ...pending, walletRequest }
  await button(page, 'Request 7.20 test CKB hold').click()
  const link = page.getByRole('link', { name: 'Review in wallet' })
  await expect(link).toHaveAttribute('href', url)
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(page.getByText(/Approval 1 of 1/)).toBeVisible()
  await page.context().route('http://127.0.0.1:18540/**', intercepted => intercepted.fulfill({ body: 'Approval fixture' }))
  const opened = page.context().waitForEvent('page')
  await link.click()
  const wallet = await opened
  await wallet.waitForLoadState()
  expect(await wallet.evaluate(() => window.opener)).toBeNull()
  await wallet.close()
  await expect(link).toBeVisible()
  await expect(page.getByText('Limit held')).toHaveCount(0)
  view.game = { ...pending, status: 'Limit held', count: 10, pendingCount: 0, held: '7.20' }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('heading', { name: 'Limit held' })).toBeVisible()
  await expect(link).toHaveCount(0)
  expect(commands).toEqual([{ action: 'join', id, version: 1, limit: '7.20' }])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('expired or non-local approval requests cannot open a wallet', async ({ page }) => {
  const walletRequest = { url: 'https://other.example/#payload', expiresAt: slot.deadline, amount: '7.20', index: 1, count: 1 }
  const { commands, view } = await fixture(page, { ...game, limit: '7.20', walletRequest, canJoin: false }, 'P10')
  view.wallet = 'interactive'
  await page.goto(invitation)
  await expect(page.getByText(/wallet address is unavailable/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Review in wallet' })).toHaveCount(0)
  walletRequest.url = 'http://127.0.0.1:18540/#expired'
  walletRequest.expiresAt = '2020-01-01T00:00:00Z'
  await button(page, 'Refresh testnet').click()
  await expect(page.getByText(/wallet request expired/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Review in wallet' })).toHaveCount(0)
  expect(commands).toEqual([])
})

const awaiting: LiveGame = {
  ...game, canJoin: false, canLeave: true, status: 'Reserving your limit', limit: '7.20', pendingCount: 1,
  walletRequest: { url: 'http://127.0.0.1:18540/#pending', expiresAt: slot.deadline, amount: '7.20', index: 1, count: 1 },
}

test('a wallet refusal clears the approval link and shows the verified outcome', async ({ page }) => {
  const { commands, view } = await fixture(page, awaiting, 'P10')
  view.wallet = 'interactive'
  await page.goto(invitation)
  const link = page.getByRole('link', { name: 'Review in wallet' })
  await expect(link).toBeVisible()
  await expect(page.getByLabel('Practice role')).toHaveCount(0)
  const warning = 'You declined this payment in your wallet.'
  view.game = { ...game, canJoin: false, warning, status: 'Release pending', limit: '7.20' }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('alert').filter({ hasText: warning })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Release pending' })).toBeVisible()
  await expect(link).toHaveCount(0)
  view.game = { ...game, warning, status: 'No charge', limit: '7.20' }
  await button(page, 'Refresh testnet').click()
  await expect(page.getByRole('heading', { name: 'No charge' })).toBeVisible()
  await expect(button(page, 'Review hold')).toBeEnabled()
  expect(commands).toEqual([])
})

test('a practice role change requires a separate click and never approves a payment', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { commands, view } = await fixture(page, awaiting, 'P10')
  view.wallet = 'interactive'
  view.practiceDesk = true
  await page.goto(invitation)
  const role = page.getByRole('combobox', { name: 'Practice role' })
  const change = button(page, 'Switch role')
  const link = page.getByRole('link', { name: 'Review in wallet' })
  await expect(link).toBeVisible()
  await expect(role).toHaveValue('P10')
  await expect(role).toHaveCSS('height', '44px')
  await expect(role.locator('option')).toHaveCount(11)
  await expect(change).toBeDisabled()
  await role.selectOption('V')
  await expect(change).toBeEnabled()
  await expect(link).toBeVisible()
  expect(commands).toEqual([])
  await change.click()
  await expect(page.getByText('Venue operator', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(invitation)
  await expect(link).toHaveCount(0)
  await expect(page.getByText('Private limit', { exact: true })).toHaveCount(0)
  await expect(role).toHaveValue('V')
  await role.selectOption('P01')
  await change.click()
  await expect(page.getByLabel('Testnet invitation link')).toHaveValue(page.url())
  expect(commands).toEqual([{ action: 'switch', role: 'V' }, { action: 'switch', role: 'P01' }])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('disconnecting during a pending approval clears role controls and wallet data', async ({ page }) => {
  const { commands, view } = await fixture(page, awaiting, 'P10')
  view.wallet = 'interactive'
  view.practiceDesk = true
  await page.goto(invitation)
  await expect(page.getByRole('link', { name: 'Review in wallet' })).toBeVisible()
  // Start entering the next code as soon as the disconnected view is interactive.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const input = document.querySelector<HTMLInputElement>('.fiber-access input:enabled')
      if (!input) return
      observer.disconnect()
      input.focus()
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
  })
  await button(page, 'Disconnect').click()
  await expect(page.getByLabel('Access code')).toBeEnabled()
  await afterPaint(page)
  await expect(page.getByLabel('Access code')).toBeFocused()
  await expect(page.getByRole('link', { name: 'Review in wallet' })).toHaveCount(0)
  await expect(page.getByLabel('Practice role')).toHaveCount(0)
  expect(commands).toEqual([{ action: 'logout' }])
})

test.describe('manual venue calendar', () => {
  test.use({ timezoneId: 'Africa/Lagos' })

  test('venue offers local times, captain publishes only that offer, staff return via invitation', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.clock.setFixedTime('2099-11-22T16:00:00Z')
    const { view, commands } = await fixture(page, null, 'V')
    view.operatorDesk = true
    view.practiceDesk = true
    view.slot = null
    await page.goto(route)
    await expect(page.getByRole('heading', { name: 'Offer a slot' })).toBeVisible()
    await expect(page.getByLabel('Practice role')).toHaveCount(0)
    await expect(page.getByText(/All times in Africa\/Lagos/)).toBeVisible()
    await expect(page.getByText(/No commercial payment/)).toBeVisible()
    const deadline = page.getByLabel('Joining deadline')
    const kickOff = page.getByLabel('Kick-off')
    const end = page.getByLabel('End time')
    await expect(deadline).toHaveValue('2099-11-22T18:00')
    await expect(kickOff).toHaveValue('2099-11-22T19:00')
    await expect(end).toHaveValue('2099-11-22T20:00')
    await page.getByLabel('Venue name').fill('  Riverside  ')
    await page.getByLabel('Field', { exact: true }).fill('North pitch')
    const offer = button(page, 'Offer slot')
    await deadline.fill('2099-11-22T19:01')
    await offer.click()
    await expect(page.getByText(/Choose a joining deadline/)).toBeVisible()
    await deadline.fill('2099-11-22T18:59')
    await offer.click()
    await expect(page.getByText(/Allow at least two minutes/)).toBeVisible()
    await deadline.fill('2099-11-22T18:00')
    await end.fill('2099-11-22T19:00')
    await offer.click()
    await expect(page.getByText(/Choose an end time/)).toBeVisible()
    expect(commands).toEqual([])
    await end.fill('2099-11-22T20:30')
    await offer.click()
    await expect(page.getByRole('heading', { name: 'Slot offered' })).toBeVisible()
    expect(commands).toEqual([{
      action: 'offer', venue: 'Riverside', resource: 'North pitch', timeZone: 'Africa/Lagos',
      deadline: '2099-11-22T17:00:00.000Z', startsAt: '2099-11-22T18:00:00.000Z', endsAt: '2099-11-22T19:30:00.000Z',
    }])
    await expect(button(page, 'Publish testnet invitation')).toHaveCount(0)
    await button(page, 'Replace offer').click()
    await expect(page.getByLabel('Venue name')).toHaveValue('Riverside')
    await expect(end).toHaveValue('2099-11-22T20:30')
    await button(page, 'Cancel').click()
    const currentOffer = view.offer
    await button(page, 'Disconnect').click()
    view.canCreate = true
    await page.getByLabel('Access code').fill('sample-captain')
    await button(page, 'Connect profile').click()
    await expect(page.getByLabel('Venue name')).toHaveCount(0)
    await button(page, 'Publish testnet invitation').click()
    await expect(page).toHaveURL(invitation)
    await expect(page.getByRole('heading', { name: 'Waiting for the venue' })).toBeVisible()
    expect(commands.at(-1)).toEqual({ action: 'publish', offer: currentOffer })
    view.actor = 'V'
    if (view.game?.inventory) {
      view.game.captain = false
      view.game.inventory.canGrant = true
    }
    await page.reload()
    await expect(page.getByLabel('Calendar reference')).toBeVisible()
    await page.getByRole('link', { name: 'Testnet games' }).click()
    await expect(button(page, 'Offer another slot')).toBeEnabled()
    await page.getByRole('link', { name: 'Open game' }).click()
    await expect(page.getByLabel('Calendar reference')).toBeVisible()
    await button(page, 'Disconnect').click()
    await expect(page.getByLabel('Access code')).toBeEnabled()
    if (view.game?.inventory) {
      view.game.captain = true
      view.game.inventory.canGrant = false
    }
    await page.getByLabel('Access code').fill('sample-captain')
    await page.getByLabel('Access code').press('Enter')
    await expect(page.getByText('Captain P01', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Testnet invitation link')).toHaveValue(page.url())
    await expect(page).toHaveURL(invitation)
    await expect(page.getByLabel('Calendar reference')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  })
})

const phoneOrigin = 'https://invite.example.invalid'
const phoneWalletOrigin = 'https://wallet.example.invalid'
const phoneNotice = 'This phone signs your approval. A dedicated Fiber node on your Mac signs the payment.'

test('only Mac captains and staff get the P10 link without access codes or credentials', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (url: string) => { document.documentElement.dataset.copied = url },
    } })
  })
  const { commands, view } = await fixture(page, { ...game, captain: true }, 'P01')
  view.phoneOrigin = phoneOrigin
  view.practiceDesk = true
  await page.goto(`${invitation}?extra=ignored#ignored`)
  const phone = page.getByLabel('Phone invitation link')
  const open = page.getByRole('link', { name: 'Open phone invitation' })
  const expected = phoneOrigin + invitation
  await expect(phone).toHaveValue(expected)
  await expect(page.getByLabel('Testnet invitation link')).toHaveValue(new URL(invitation, page.url()).href)
  await expect(open).toHaveAttribute('href', expected)
  await expect(open).toHaveAttribute('rel', 'noopener noreferrer')
  await button(page, 'Copy phone link').click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', expected)
  await expect(page.getByText('Phone link copied.')).toBeVisible()
  const role = page.getByLabel('Practice role')
  await expect(role.locator('option[value="P10"]')).toHaveCount(0)
  await role.selectOption('V')
  await button(page, 'Switch role').click()
  await expect(page.getByText('Venue operator', { exact: true })).toBeVisible()
  await expect(phone).toHaveValue(expected)
  await role.selectOption('P09')
  await button(page, 'Switch role').click()
  await expect(page.getByText('Player P09', { exact: true })).toBeVisible()
  await expect(phone).toHaveCount(0)
  expect(commands.map(item => item.action)).toEqual(['switch', 'switch'])
})

test('phone invitation stays on one game across login, wallet approval and return', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { commands, view } = await fixture(page, game, null)
  view.phone = true
  view.wallet = 'interactive'
  view.phoneWalletOrigin = phoneWalletOrigin
  await page.goto(invitation)
  await expect(page.getByText(phoneNotice)).toBeVisible()
  await expect(button(page, 'Open sidebar')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Testnet games' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /demo/i })).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('Access code').fill('sample-player')
  await button(page, 'View invitation').click()
  await expect(page.getByText('Player P10')).toBeVisible()
  await button(page, 'Review hold').click()
  await expect(page.getByText(/separately in your phone wallet/)).toBeVisible()
  await expect(page.getByText(phoneNotice)).toBeVisible()
  const url = `${phoneWalletOrigin}/#opaque-request`
  view.game = { ...awaiting, walletRequest: { url, expiresAt: slot.deadline, amount: '7.20', index: 1, count: 1 } }
  await button(page, 'Request 7.20 test CKB hold').click()
  const link = page.getByRole('link', { name: 'Review in wallet' })
  await expect(link).toHaveAttribute('href', url)
  await page.context().route(`${phoneWalletOrigin}/**`, intercepted => intercepted.fulfill({ body: 'Wallet fixture' }))
  const opened = page.context().waitForEvent('page')
  await link.click()
  const wallet = await opened
  await wallet.waitForLoadState()
  expect(await wallet.evaluate(() => window.opener)).toBeNull()
  await wallet.close()
  await expect(link).toBeVisible()
  await expect(page.getByText('Limit held')).toHaveCount(0)
  view.game = { ...game, status: 'Limit held', held: '7.20', limit: '7.20', canJoin: false }
  await button(page, 'Refresh testnet').click()
  await expect(page.getByRole('heading', { name: 'Limit held' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Limit held' })).toBeVisible()
  await expect(link).toHaveCount(0)
  await button(page, 'Disconnect').click()
  await expect(button(page, 'View invitation')).toBeEnabled()
  await expect(page).toHaveURL(invitation)
  expect(commands.map(item => item.action)).toEqual(['login', 'join', 'logout'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('opening a wallet receipt goes straight to the original claim after login and never submits it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { commands, view } = await fixture(page, {
    ...game, state: 'cancelled', status: 'Refund due', canJoin: false, canClaim: true,
    paid: '7.20', limit: '7.20', owed: '7.20', totals: { paid: '72.00', received: '64.80', owed: '7.20' },
  }, null)
  view.phone = true
  view.device = true
  view.wallet = 'interactive'
  view.phoneWalletOrigin = phoneWalletOrigin
  await page.goto(`${invitation}#receipt`)
  await page.getByLabel('Access code').fill('sample-player')
  await button(page, 'View invitation').click()
  const heading = page.getByRole('heading', { name: 'Your receipt' })
  await expect(heading).toBeVisible()
  await afterPaint(page)
  await expect(heading).toBeFocused()
  await expect(heading).toBeInViewport()
  await expect(button(page, 'Claim 7.20 test CKB')).toBeInViewport()
  await page.reload()
  await expect(heading).toBeFocused()
  await expect(button(page, 'Claim 7.20 test CKB')).toBeInViewport()
  expect(commands.map(c => c.action)).toEqual(['login'])
})

test('phone wallet rejects local addresses, other hosts, wrong paths and missing configuration', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { view, commands } = await fixture(page, { ...awaiting }, 'P10')
  view.phone = true
  view.wallet = 'interactive'
  view.phoneWalletOrigin = phoneWalletOrigin
  await page.goto(invitation)
  const warning = page.getByText(/wallet address is unavailable/)
  await expect(warning).toBeVisible()
  for (const url of [`${phoneWalletOrigin}.other.invalid/#bad`, `${phoneWalletOrigin}/other#bad`,
    `${phoneWalletOrigin}/?bad#bad`, 'http://wallet.example.invalid/#bad', `${phoneWalletOrigin}/#no-origin`]) {
    if (url.endsWith('#no-origin')) delete view.phoneWalletOrigin
    view.game = { ...awaiting, walletRequest: { url, expiresAt: slot.deadline, amount: '7.20', index: 1, count: 1 } }
    await button(page, 'Refresh testnet').click()
    await expect(button(page, 'Refresh testnet')).toBeEnabled()
    await expect(warning).toBeVisible()
    await expect(page.getByRole('link', { name: 'Review in wallet' })).toHaveCount(0)
  }
  expect(commands).toEqual([])
})

test('managed phone keeps the chosen amount after a racing join and requires a fresh review', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const { view, commands } = await fixture(page, game, 'P01')
  Object.assign(view, { phone: true, teamInvite: true, wallet: 'prepared' })
  let conflict = true
  const rejected: Command[] = []
  await page.route('**/api/testnet*', route => {
    if (!conflict || route.request().method() === 'GET') return route.fallback()
    rejected.push(route.request().postDataJSON())
    view.game = { ...game, count: 1, version: 2 }
    conflict = false
    return route.fulfill({ status: 409, json: { error: 'The game changed.', refreshGame: true } })
  })
  await page.goto(invitation)
  await expect(page.getByText('Player P01', { exact: true })).toBeVisible()
  await expect(page.getByText(/Quorate signs the payment/)).toBeVisible()
  await expect(page.getByRole('link', { name: /wallet/ })).toHaveCount(0)
  await expect(button(page, 'Close joining')).toHaveCount(0)
  const limit = page.getByRole('radio', { name: /8\.00/ })
  await limit.check()
  await button(page, 'Review hold').click()
  await button(page, 'Hold up to 8.00 test CKB').click()
  await expect(page.getByText(/We refreshed the details/)).toBeVisible()
  await expect(limit).toBeChecked()
  await expect(button(page, 'Hold up to 8.00 test CKB')).toHaveCount(0)
  expect(rejected).toEqual([{ action: 'join', id, version: 1, limit: '8.00' }])
  expect(commands).toEqual([])
  await button(page, 'Review hold').click()
  await button(page, 'Hold up to 8.00 test CKB').click()
  await expect.poll(() => commands).toEqual([{ action: 'join', id, version: 2, limit: '8.00' }])
})

test('operator requests one private seat code at a time and keeps it out of links', async ({ page }) => {
  const teamOrigin = 'https://team.example.invalid'
  const { view, commands } = await fixture(page, { ...game, inventory: {
    ...calendar, canGrant: false, status: 'leased', calendarReference: 'Private-hold',
  }, canJoin: false }, 'V')
  Object.assign(view, { operatorDesk: true, phoneOrigin, teamOrigin })
  const requests: string[] = []
  const sample = 'a1b2'.repeat(4)
  await page.route('**/api/player-code*', route => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.headers()['x-quorate-actor']).toBe('V')
    expect(new URL(request.url()).search).toBe(`?id=${id}`)
    const { seat } = request.postDataJSON()
    requests.push(seat)
    return route.fulfill({ json: { code: sample, seat } })
  })
  await page.goto(invitation)
  const select = page.getByRole('combobox', { name: 'Player', exact: true })
  await expect(select.locator('option')).toHaveCount(9)
  await expect(page.getByLabel('Team invitation link')).toHaveValue(teamOrigin + invitation)
  await expect(page.getByLabel('Phone invitation link')).toHaveValue(phoneOrigin + invitation)
  expect(requests).toEqual([])
  await button(page, 'Show P01 code').click()
  await expect(page.getByLabel('Private code for P01')).toHaveValue(sample)
  await select.selectOption('P09')
  await expect(page.getByLabel('Private code for P01')).toHaveCount(0)
  await button(page, 'Show P09 code').click()
  await expect(page.getByLabel('Private code for P09')).toHaveValue(sample)
  expect(page.url()).not.toContain(sample)
  await expect(page.getByLabel('Team invitation link')).toHaveValue(teamOrigin + invitation)
  await button(page, 'Hide code').click()
  await expect(page.getByLabel('Private code for P09')).toHaveCount(0)
  expect(requests).toEqual(['P01', 'P09'])
  expect(commands).toEqual([])
})
