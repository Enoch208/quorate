import { expect, test } from '@playwright/test'
import type { LiveGame, TestnetView } from '../apps/web/lib/testnet'
import { publicTeamOrigin } from '../apps/web/lib/team-origin'

const id = 'e'.repeat(48)
const invitation = `/dashboard/testnet/${id}`
const wallet = 'https://wallet.example.invalid'
const game: LiveGame = {
  id, version: 1, captain: false, count: 0, pendingCount: 0, price: null, nextPrice: null,
  state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
  canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
  held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
  totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
  venue: 'Riverside', startsAt: '2099-11-22T19:00:00Z', deadline: '2099-11-22T17:00:00Z', total: '72.00',
  inventory: { mode: 'operator', resource: 'Local field', timeZone: 'UTC', endsAt: '2099-11-22T20:00:00Z', practice: false,
    status: 'leased', expiresAt: '2099-11-22T17:10:00Z', amendments: 0, canGrant: false },
}
const base: TestnetView = { enabled: true, actor: null, reason: null, slot: null, canCreate: false, games: [], game: null }

for (const [actor, width] of [['P01', 375], ['P10', 390]] as const)
  test(`player ${actor} requests a phone signature and a return without staff access`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 844 })
    const view: TestnetView = { ...base, teamInvite: true, phone: true }
    const actions: string[] = []
    const url = `${wallet}/#simulated-review`
    await page.route('**/api/testnet*', async route => {
      const req = route.request()
      expect(new URL(req.url()).search).toBe(`?id=${id}`)
      if (req.method() === 'POST') {
        const command = req.postDataJSON()
        actions.push(command.action)
        expect(await req.headerValue('x-quorate-actor')).toBe(command.action === 'login' ? null : actor)
        if (command.action === 'login') Object.assign(view, {
          actor, independent: true, device: true, phoneWalletOrigin: wallet, game, wallet: 'interactive',
        })
        if (command.action === 'join') view.game = {
          ...game, canJoin: false, limit: '7.20', status: 'Reserving your limit',
          walletRequest: { url, expiresAt: game.deadline, amount: '7.20', index: 1, count: 1 },
        }
        if (command.action === 'claim' && view.game) view.game.canClaim = false
      }
      await route.fulfill({ json: view })
    })
    await page.goto(invitation)
    await page.getByLabel('Access code').fill('test-only')
    await page.getByLabel('Access code').press('Enter')
    await expect(page.getByText(`Player ${actor}`, { exact: true })).toBeVisible()
    await expect(page.getByText(new RegExp(`Sign each payment on the phone paired with ${actor}`))).toBeVisible()
    await expect(page.getByText(/Quorate signs|prepared wallet|Captain P01/)).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Use my browser wallet' })).toHaveAttribute('href', wallet)
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await click('Review hold')
    await click('Request 7.20 test CKB hold')
    await expect(page.getByRole('link', { name: 'Review in wallet' })).toHaveAttribute('href', url)
    await expect(page.getByRole('link', { name: 'Use my browser wallet' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    view.game = { ...game, state: 'cancelled', limit: '7.20', status: 'Refund due',
      paid: '7.20', owed: '7.20', canJoin: false, canClaim: true }
    await page.goto(`${invitation}#receipt`)
    await page.reload()
    await click('Claim 7.20 test CKB')
    await expect(page.getByText(/switch to your original wallet tab/)).toBeVisible()
    await click('Request 7.20 test CKB')
    await expect(page.getByText(/Return to your original wallet tab/)).toBeVisible()
    view.game = { ...view.game, status: 'Refund received', owed: '0.00', received: '7.20', canClaim: false }
    await click('Refresh testnet')
    await expect(page.getByRole('heading', { name: 'Refund received' })).toBeVisible()
    expect(actions).toEqual(['login', 'join', 'claim'])
  })

test('independent venue offers all ten seats on one team link', async ({ page }) => {
  const staff = { ...base, actor: 'V', independent: true, operatorDesk: true, teamOrigin: publicTeamOrigin,
    game: { ...game, canJoin: false, canReject: true } }
  await page.route('**/api/testnet*', route => route.fulfill({ json: staff }))
  await page.route('**/api/player-code*', route => {
    expect(route.request().postDataJSON()).toEqual({ seat: 'P10' })
    return route.fulfill({ json: { seat: 'P10', code: 'a'.repeat(16) } })
  })
  await page.goto(invitation)
  await expect(page.getByLabel('Team invitation link')).toHaveValue(publicTeamOrigin + invitation)
  await expect(page.getByLabel('Phone invitation link')).toHaveCount(0)
  await expect(page.getByRole('option')).toHaveCount(10)
  await page.getByRole('combobox').selectOption('P10')
  await page.getByRole('button', { name: 'Show P10 code' }).click()
  await expect(page.getByLabel('Private code for P10')).toBeVisible()
  await page.getByRole('combobox').selectOption('P01')
  await expect(page.getByLabel('Private code for P10')).toHaveCount(0)
})
