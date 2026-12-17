import { webOrigin } from './web-origin'
import { expect, type Page, test } from '@playwright/test'
import type { GameAction, GameView, NewGame } from '../apps/web/lib/games'

const offer: NewGame = {
  venue: 'Holland Park',
  startsAt: '2099-03-22T19:30:00.000Z',
  deadline: '2099-03-22T15:30:00.000Z',
  total: '108.00',
  seed: 'nine',
}

async function submit(page: Page, data: NewGame | GameAction, id = '') {
  const response = await page.request.post(id ? `/api/games/${id}` : '/api/games', {
    data, headers: { Origin: webOrigin },
  })
  expect(response.ok(), await response.text()).toBeTruthy()
  return await response.json() as GameView
}

test('Play again keeps the London slot across the clock change without copying payments or players', async ({ page }) => {
  const { id } = await submit(page, offer)
  await submit(page, { action: 'join', limit: '10.80' }, id)
  const original = await submit(page, { action: 'close' }, id)
  expect(original.me?.paid).toBe('10.80')
  await page.goto(`/games/${id}`)
  await page.getByRole('link', { name: 'Play again' }).click()
  await expect(page.locator('[name=venue]')).toHaveValue(offer.venue)
  await expect(page.locator('[name=startsAt]')).toHaveValue('2099-03-29T19:30')
  await expect(page.locator('[name=lead]')).toHaveValue('4')
  await expect(page.getByRole('radio', { name: offer.total })).toBeChecked()
  await expect(page.locator('[name=seed]')).toHaveValue('empty')
  await page.locator('[name=venue]').fill('Holland Park South')
  await page.getByRole('button', { name: 'Review invitation' }).click()
  await expect(page.getByText('0 of 10 interested')).toBeVisible()
  expect(await (await page.request.get('/api/games')).json()).toEqual([original])
  await page.getByRole('button', { name: 'Publish invitation' }).click()
  const link = page.getByRole('textbox', { name: 'Invitation link' })
  await expect(link).toHaveValue(/\/join\/[\da-f]{48}$/)
  const nextId = (await link.inputValue()).split('/').at(-1)
  expect(nextId).not.toBe(id)
  const next = await (await page.request.get(`/api/games/${nextId}`)).json()
  expect(next).toMatchObject({
    venue: 'Holland Park South', startsAt: '2099-03-29T18:30:00.000Z', deadline: '2099-03-29T14:30:00.000Z',
    total: offer.total, seed: 'empty', count: 0, state: 'open', me: null, match: null,
    ledger: { collected: '0.00', owed: '0.00', refunded: '0.00' },
  })
  expect(await (await page.request.get(`/api/games/${id}`)).json()).toEqual(original)
  await link.focus()
  await expect(link).toHaveCSS('outline-style', 'none')
  await expect(link.locator('..')).not.toHaveCSS('box-shadow', 'none')
})

test('the captain can repeat a cancelled game after the next weekly deadline has passed', async ({ page, browser }) => {
  const { id } = await submit(page, offer)
  await submit(page, { action: 'cancel' }, id)
  await page.clock.setFixedTime(new Date('2099-03-29T15:00:00Z'))
  await page.goto(`/games/${id}`)
  await page.getByRole('link', { name: 'Play again' }).click()
  await expect(page.locator('[name=startsAt]')).toHaveValue('2099-04-05T19:30')
  const other = await browser.newPage()
  try {
    await other.goto(page.url())
    await expect(other.getByText('Only the captain can repeat this game.')).toBeVisible()
    await expect(other.locator('[name=venue]')).toHaveCount(0)
  } finally {
    await other.close()
  }
})
