import { expect, test } from '@playwright/test'
import type { Command, LiveGame, TestnetView } from '../apps/web/lib/testnet'

test('the fixed invitation shows eight places and one reviewed payment across dashboard widths', async ({ page }) => {
  const id = 'b'.repeat(48)
  const slot = {
    venue: 'Riverside', startsAt: '2099-11-22T19:00:00Z', deadline: '2099-11-22T17:00:00Z',
    total: '72.00', exactEight: true,
    inventory: { mode:'operator', resource:'Pitch 3', timeZone:'UTC', endsAt:'2099-11-22T20:00:00Z', practice:false },
  } as const
  const game: LiveGame = {
    ...slot, id, version: 1, captain: false, count: 7, pendingCount: 0, price: null, nextPrice: null,
    state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
    canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
    held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
    totals:{ paid:'0.00', received:'0.00', owed:'0.00' }, proofs:[], warning:null,
    inventory:{ ...slot.inventory, expiresAt:'2099-11-22T17:10:00Z', status:'leased', amendments:0, canGrant:false },
  }
  const view: TestnetView = { enabled:true, reason:null, actor:'P01', slot, games:[], game:null, canCreate:true }
  const requests: Command[] = []
  await page.route('**/api/testnet*', async route => {
    if (route.request().method() === 'POST') requests.push(route.request().postDataJSON())
    await route.fulfill({ json:view })
  })
  await page.goto('/dashboard/testnet')
  await expect(page.getByText('0 of 8 interested')).toBeVisible()
  await expect(page.getByText('8 players')).toBeVisible()
  await expect(page.getByText('9.00')).toBeVisible()
  Object.assign(view,{ game, actor:'P08', canCreate:false })
  await page.goto(`/dashboard/testnet/${id}`)
  for (const [width,height] of [[375,812],[390,844],[820,960],[1440,900]]) {
    await page.setViewportSize({ width,height })
    await expect(page.getByText('7 of 8 held')).toBeVisible()
    await expect(page.getByRole('heading',{name:'Your fixed share'})).toBeVisible()
    await expect(page.getByRole('radio')).toHaveCount(0)
    await expect(page.locator('.places i')).toHaveCount(8)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  const review = page.getByRole('button',{ name:'Review hold' })
  await review.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText(/will reserve 9.00 test CKB in one hold/)).toBeVisible()
  expect(requests).toEqual([])
  await page.getByRole('button',{name:'Hold 9.00 test CKB', exact:true}).click()
  await expect.poll(() => requests).toEqual([{ action:'join', limit:'9.00', id, version:1 }])
})
