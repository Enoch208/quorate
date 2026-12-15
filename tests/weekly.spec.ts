import { expect, test } from '@playwright/test'
import type { LiveGame, TestnetView } from '../apps/web/lib/testnet'
import { dates, type WeeklyCommand, type WeeklyView } from '../apps/web/lib/weekly'

const id = 'f'.repeat(48)
const context = `/dashboard/testnet/${id}`
const slot = { venue: 'Riverside', startsAt: '2099-03-07T17:00:00Z', deadline: '2099-03-07T16:00:00Z', total: '72.00' }
const game: LiveGame = {
  ...slot, id, version: 1, captain: false, count: 0, pendingCount: 0, price: null, nextPrice: null,
  state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
  canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
  held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
  totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
}

for (const [width, height] of [[375, 812], [390, 844], [768, 1024], [1440, 900]]) {
  test(`weekly review, six dates, pause and revoke never submit a payment at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const phone = width === 390
    const source = { id, venue: slot.venue, practice: true, resource: 'North', timeZone: 'Europe/London', payee: 'b'.repeat(66), captain: 'P01' }
    const weekly: WeeklyView = {
      source, context: id, version: 0, weeks: [], months: [],
      defaults: { first: '2099-03-07', from: '16:00', to: '19:00', limit: '7.20', monthly: '36.00', mode: 'remind' },
    }
    if (phone) weekly.inviteOnly = true
    const view: TestnetView = {
      weekly, enabled: true, reason: null, actor: phone ? 'P10' : 'P02', phone, slot: phone ? null : slot,
      canCreate: false, games: [], game: { ...game },
    }
    const operations: string[] = []
    await page.route('**/api/testnet*', async route => {
      if (route.request().method() === 'POST') {
        const command: WeeklyCommand = route.request().postDataJSON()
        if (phone) {
          expect(new URL(route.request().url()).searchParams.get('id')).toBe(id)
          expect(route.request().headers()['x-quorate-actor']).toBe('P10')
        }
        expect(command.action).toBe('weekly')
        expect(command.version).toBe(weekly.version)
        expect(command.data.context).toBe(id)
        operations.push(command.operation)
        weekly.version++
        if (command.data.terms) {
          weekly.rule = { ...source, ...command.data.terms, version: weekly.version, status: 'active', skipped: [], recordedAt: slot.deadline }
          weekly.weeks = dates(command.data.terms.first).map(date => ({ date, past: false, matches: [], skipped: false }))
          weekly.months = [{ month: '2099-03', paid: '0.00', reserved: '0.00', remaining: '36.00' }]
        } else if (weekly.rule) {
          weekly.rule.version = weekly.version
          weekly.rule.status = command.operation === 'revoke' ? 'revoked' : command.operation === 'pause' ? 'paused' : 'active'
          const target = weekly.weeks.find(week => week.date === command.data.date)
          if (target) target.skipped = command.operation === 'skip'
        }
      }
      await route.fulfill({ json: view })
    })
    const action = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto(context)
    const summary = page.locator('summary').filter({ hasText: 'Weekly football' })
    await summary.press('Enter')
    await action('Set up weekly football').click()
    await expect(page.getByLabel('Weekly prompt').locator('option[value="auto"]')).toHaveJSProperty('disabled', true)
    await page.getByLabel('Weekly prompt').selectOption('ask')
    await page.getByLabel('Game limit').selectOption('8.00')
    await page.getByLabel('Monthly budget').fill('1.00')
    await expect(action('Review schedule')).toBeDisabled()
    await page.getByLabel('Monthly budget').fill('36.00')
    await action('Review schedule').click()
    await expect(page.getByRole('list', { name: 'Next six dates' }).locator('li')).toHaveCount(6)
    expect(operations).toEqual([])
    await action('Save schedule').click()
    await expect(page.getByText('Schedule saved.')).toBeVisible()
    await expect(summary).toBeFocused()
    if (phone) await expect(page.locator('.weekly a')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await action('Skip 2099-03-14').click()
    await action('Restore 2099-03-14').click()
    await action('Pause').click()
    await action('Resume').click()
    await action('Revoke').click()
    await action('Confirm revocation').click()
    await expect(page.getByText('Schedule revoked.')).toBeVisible()
    expect(operations).toEqual(['save', 'skip', 'restore', 'pause', 'resume', 'revoke'])
  })
}
