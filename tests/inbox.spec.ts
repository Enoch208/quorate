import { expect, test } from '@playwright/test'
import type { InboxCommand, InboxMessage, InboxView } from '../apps/web/lib/inbox'
import type { LiveGame, TestnetView } from '../apps/web/lib/testnet'

const id = 'a'.repeat(48)
const slot = { venue: 'Riverside', startsAt: '2099-03-07T17:00:00Z', deadline: '2099-03-07T16:00:00Z', total: '72.00' }
const game: LiveGame = {
  ...slot, id, version: 1, captain: false, count: 9, pendingCount: 0, price: '8.00', nextPrice: '7.20',
  state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
  canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
  held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
  totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
}
const message: InboxMessage = {
  id: 'b'.repeat(32), game: id, kind: 'threshold', read: false, practice: true, reminder: false, resolved: false,
  venue: slot.venue, startsAt: slot.startsAt, timeZone: 'Europe/London', expires: slot.deadline,
  at: '2099-03-07T14:00:00Z', amount: '7.20',
}

for (const [width, height] of [[375, 812], [390, 844], [800, 900], [1440, 900]]) {
  test(`game inbox keeps focus, preferences and read state at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const inbox: InboxView = { game: id, subscribed: false, messages: [] }
    const view: TestnetView = { enabled: true, reason: null, phone: width < 500, actor: 'P10', slot: null, canCreate: false, games: [], game, inbox }
    const commands: InboxCommand[] = []
    await page.route('**/api/testnet*', async route => {
      const request = route.request()
      if (request.method() === 'POST') {
        expect(new URL(request.url()).searchParams.get('id')).toBe(id)
        expect(request.headers()['x-quorate-actor']).toBe('P10')
        const command = request.postDataJSON()
        commands.push(command)
        if (command.operation === 'subscribe') {
          inbox.subscribed = true
          inbox.messages.push({ ...message })
        } else if (command.operation === 'read') inbox.messages[0].read = true
        else if (command.operation === 'dismiss') inbox.messages = []
      }
      await route.fulfill({ json: view })
    })
    const trigger = page.getByRole('button', { name: /^Inbox,/ })
    const dialog = page.getByRole('dialog', { name: 'Game inbox' })
    const close = dialog.getByRole('button', { name: 'Close inbox' })
    const checkbox = dialog.getByRole('checkbox', { name: /one more player/ })
    await page.goto(`/dashboard/testnet/${id}`)
    await trigger.press('Enter')
    await expect(close).toBeFocused()
    await expect(dialog.getByText('You’re up to date')).toBeVisible()
    await expect(checkbox).not.toBeChecked()
    await checkbox.press('Space')
    await expect(checkbox).toBeChecked()
    await expect(dialog.getByRole('heading', { name: /7\.20 test CKB each/ })).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'Open game' })).toHaveAttribute('href', `/dashboard/testnet/${id}`)
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await dialog.getByRole('button', { name: 'Mark as read' }).press('Enter')
    await expect(dialog.getByRole('status')).toHaveText('0 unread')
    await expect(close).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await page.reload()
    await trigger.press('Enter')
    await expect(checkbox).toBeChecked()
    await expect(dialog.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Dismiss' }).press('Enter')
    await expect(dialog.getByText('You’re up to date')).toBeVisible()
    await close.press('Enter')
    await expect(trigger).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(commands).toEqual([
      { action: 'inbox', operation: 'subscribe', game: id, message: null },
      { action: 'inbox', operation: 'read', game: id, message: message.id },
      { action: 'inbox', operation: 'dismiss', game: id, message: message.id },
    ])
  })
}

test('weekly inbox takes keyboard focus to the private skip review without sending a command', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const date = '2099-03-07'
  const view: TestnetView = {
    enabled: true, reason: null, phone: true, actor: 'P10', slot: null, canCreate: false, games: [], game,
    inbox: { game: id, subscribed: false, messages: [{
      ...message, kind: 'weekly', weekly: { date, mode: 'ask', pending: false, opens: null },
    }] },
    weekly: {
      context: id, version: 1, inviteOnly: true, months: [], weeks: [{ date, matches: [], past: false, skipped: false }],
      rule: {
        id, venue: slot.venue, captain: 'P01', resource: 'Pitch', payee: 'V', timeZone: message.timeZone,
        practice: true, mode: 'ask', first: date, limit: '7.20', monthly: '32.00', from: '15:00', to: '19:00',
        version: 1, status: 'active', skipped: [], recordedAt: message.at,
      },
    },
  }
  const posted: unknown[] = []
  await page.route('**/api/testnet*', async route => {
    if (route.request().method() === 'POST') posted.push(route.request().postDataJSON())
    await route.fulfill({ json: view })
  })
  await page.goto(`/dashboard/testnet/${id}`)
  await page.getByRole('button', { name: /^Inbox,/ }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Game inbox' })
  await expect(dialog.getByText(/You approve each payment/)).toBeVisible()
  await expect(dialog.getByRole('heading', { name: /Up to 7.20 test CKB/ })).toBeVisible()
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByRole('link', { name: 'Review or skip' }).press('Enter')
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('button', { name: `Skip ${date}` })).toBeFocused()
  expect(posted).toEqual([])
})
