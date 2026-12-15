import { expect, test } from '@playwright/test'
import type { Command, LiveGame, Slot, TestnetView } from '../apps/web/lib/testnet'

const id = 'a'.repeat(48)
const previous = 'b'.repeat(48)
const revision = 'c'.repeat(48)
const regular: Slot = {
  venue: 'Riverside', startsAt: '2099-03-07T17:00:00Z', deadline: '2099-03-07T16:00:00Z', total: '72.00',
  inventory: { mode: 'operator', practice: false, resource: 'North pitch', endsAt: '2099-03-07T18:00:00Z', timeZone: 'UTC' },
}
const reduced: Slot = {
  ...regular, total: '60.00', reduction: { previous, revision, prior: regular.total, effectiveAt: '2099-03-07T15:00:00Z' },
}

for (const [width, height] of [[375, 812], [390, 844], [800, 900], [1440, 900]]) {
  test(`venue approves the reduced price and players review one share at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const view: TestnetView = {
      enabled: true, reason: null, actor: 'V', slot: regular, canCreate: false, canReduce: true, offer: previous,
      operatorDesk: true, game: null, games: [],
    }
    const commands: Command[] = []
    await page.route('**/api/testnet*', async route => {
      if (route.request().method() === 'POST') {
        const input = route.request().postDataJSON()
        commands.push(input)
        if (input.action === 'reduce') {
          view.slot = reduced
          view.offer = revision
          view.canReduce = false
        }
      }
      await route.fulfill({ json: view })
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.goto('/dashboard/testnet')
    await page.getByText('Reduce the price for ten players').press('Enter')
    await button('Reduce now').click()
    expect(commands).toEqual([])
    await page.getByRole('checkbox', { name: /unsold/ }).press('Space')
    await fits()
    await button('Reduce now').press('Enter')
    await expect(page.getByText(/Price reduced to/)).toBeVisible()
    expect(commands).toEqual([{ action: 'reduce', offer: previous, floor: '60.00', attested: true, effectiveAt: null }])
    await fits()
    view.actor = 'P01'
    view.canCreate = true
    await page.reload()
    await expect(page.getByText('10 players', { exact: true })).toBeVisible()
    await expect(page.getByText('9 players', { exact: true })).toHaveCount(0)
    await fits()
    const game: LiveGame = {
      ...reduced, id, version: 1, captain: false, count: 9, pendingCount: 0, price: null, nextPrice: null,
      state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
      canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
      held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
      totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
      inventory: {
        mode: 'operator', resource: 'North pitch', practice: false, timeZone: 'UTC',
        endsAt: '2099-03-07T18:00:00Z', expiresAt: '2099-03-07T16:10:00Z',
        status: 'leased', canGrant: false, amendments: 0,
      },
    }
    view.actor = 'P02'
    view.game = game
    view.canCreate = false
    await page.goto(`/dashboard/testnet/${id}`)
    await expect(page.getByRole('radio')).toHaveCount(1)
    await expect(page.getByRole('radio', { name: /6\.00/ })).toBeChecked()
    await button('Review hold').press('Enter')
    await expect(button('Hold 6.00 test CKB')).toBeVisible()
    await expect(page.getByText(/only if all ten players join/)).toBeVisible()
    await fits()
    expect(commands.length).toBe(1)
  })
}
