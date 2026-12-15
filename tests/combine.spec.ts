import { expect, test } from '@playwright/test'
import type { CombineCommand, CombineView } from '../apps/web/lib/combine'
import type { LiveGame, TestnetView } from '../apps/web/lib/testnet'

const id = 'a'.repeat(48)
const slot = { venue: 'Riverside', startsAt: '2099-03-07T17:00:00Z', deadline: '2099-03-07T16:00:00Z', total: '72.00' }

for (const [width, height] of [[375, 812], [390, 844], [800, 900], [1440, 900]]) {
  test(`mixed group captain approves one roster and separately reviews one hold at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const combine: CombineView = {
      six: 6, four: 4, captain: true, side: 'four', approvals: 1, phase: 'voting', price: '7.20',
      operations: ['approve', 'decline'], recovered: false, funding: false,
    }
    const game: LiveGame = {
      ...slot, id, version: 1, captain: false, count: 0, pendingCount: 0, price: null, nextPrice: null,
      state: 'open', reference: null, canJoin: false, canLeave: false, canClose: false, canCancel: false,
      canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
      held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
      totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
      inventory: {
        mode: 'operator', resource: 'Field 1', practice: true, timeZone: 'Europe/London',
        endsAt: '2099-03-07T18:00:00Z', expiresAt: '2099-03-07T16:10:00Z',
        status: 'leased', canGrant: false, amendments: 0,
      },
      combine,
    }
    const view: TestnetView = { enabled: true, reason: null, actor: 'P07', slot, canCreate: false, games: [], game }
    const operations: CombineCommand[] = []
    await page.route('**/api/testnet*', async route => {
      if (route.request().method() === 'POST') {
        operations.push(route.request().postDataJSON())
        game.canJoin = true
        game.version++
        combine.phase = 'approved'
        combine.approvals++
        combine.operations = ['decline']
      }
      await route.fulfill({ json: view })
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto(`/dashboard/testnet/${id}`)
    await expect(page.getByRole('heading', { name: 'Two groups, one game' })).toBeVisible()
    await expect(button('Review hold')).toHaveCount(0)
    await button('Approve mixed game').click()
    await expect(page.getByRole('heading', { name: 'Approve mixed game' })).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await button('Go back').click()
    await expect(button('Approve mixed game')).toBeFocused()
    expect(operations).toEqual([])
    await button('Approve mixed game').press('Enter')
    await button('Confirm choice').click()
    await expect(page.getByRole('radio')).toHaveCount(1)
    await expect(page.getByRole('radio', { name: /7.20/ })).toBeChecked()
    await button('Review hold').click()
    await expect(button('Hold up to 7.20 test CKB')).toBeVisible()
    expect(operations).toEqual([{ action: 'combine', game: id, operation: 'approve', version: 1 }])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}
