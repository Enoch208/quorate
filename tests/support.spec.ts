import { expect, test } from '@playwright/test'
import type { Evidence, SupportCommand, SupportView } from '../apps/web/lib/support'
import type { TestnetView } from '../apps/web/lib/testnet'

const game = 'b'.repeat(48)
const at = '2099-03-07T17:00:00Z'
const refund: Evidence = {
  line: 'leg-25', kind: 'Refund', amount: '1.00', state: 'Refund due',
  booking: 'booked', calendar: 'booked', checkedAt: at,
}

for (const [width, height] of [[375, 812], [390, 844], [768, 1024], [1440, 900]]) {
  test(`private receipt case stays on this invitation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const support: SupportView = {
      current: game, venue: false, cases: [], receipt: { game, version: 12, lines: [refund] },
    }
    const phone = width < 500
    const actor = phone ? 'P10' : 'P02'
    const view: TestnetView = {
      enabled: true, phone, device: phone, actor, canCreate: false, games: [], reason: null, slot: null, support,
      game: {
        venue: 'Riverside', deadline: at, startsAt: at, total: '72.00', id: game, version: 12, captain: false,
        count: 9, pendingCount: 0, price: '8.00', nextPrice: '7.20', state: 'booked', reference: 'QB-42',
        canJoin: false, canLeave: false, canCancel: false, canClose: false, canConfirm: false, canReject: false,
        canClaim: true, limit: '9.00', status: 'Booked', held: '0.00', paid: '9.00', released: '0.00', owed: '1.00',
        received: '0.00', totals: { paid: '80.00', owed: '8.00', received: '0.00' }, proofs: [], warning: null,
      },
    }
    const posts: SupportCommand[] = []
    await page.route('**/api/testnet*', async route => {
      const req = route.request()
      if (req.method() === 'POST') {
        expect(new URL(req.url()).searchParams.get('id')).toBe(game)
        expect(req.headers()['x-quorate-actor']).toBe(actor)
        posts.push(req.postDataJSON())
        support.cases.push({
          game, version: 12, venue: 'Riverside', issue: 'missing', status: 'Submitted', reference: 'Q-7F940E81A4BC68DE',
          evidence: refund, history: [{ at, revision: 1, update: 'opened', evidence: refund }], replies: [],
        })
      }
      await route.fulfill({ json: view })
    })
    await page.goto(`/dashboard/testnet/${game}`)
    const panel = page.locator('.receipt-support')
    await panel.locator('summary').first().press('Enter')
    await panel.getByLabel('What happened?').selectOption('missing')
    await panel.getByRole('button', { name: 'Submit report' }).press('Enter')
    await expect(panel.getByText(/opened. Follow its progress/)).toBeFocused()
    await panel.locator('summary').filter({ hasText: 'Case history' }).press('Enter')
    await expect(panel.getByRole('listitem').getByText(/player reported this payment/)).toBeVisible()
    await panel.getByLabel('What happened?').selectOption('missing')
    await expect(panel.getByRole('button', { name: 'Submit report' })).toHaveCount(0)
    expect(posts).toEqual([{ action: 'support', game, version: 12, request: { operation: 'open', line: 'leg-25', issue: 'missing' } }])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}
