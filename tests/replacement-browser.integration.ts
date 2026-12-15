import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, type Page, webkit } from '@playwright/test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { identify, login } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { fixture } from './replacement-db.ts'
import { db } from './temporary-db.ts'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

async function commit(page: Page, name: string) {
  const response = page.waitForResponse(r => r.url().includes('/api/testnet') && r.request().method() === 'POST')
  await click(page, name)
  assert.equal((await response).status(), 200)
}

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} transfers one paid place, updates both passes and claims the previous holder’s share`, async t => {
    const { p, id, view, drain } = await fixture(false)
    const browser = await engine.launch()
    t.after(() => browser.close())
    const open = async (actor: string, width: number) => {
      const page = await browser.newPage({
        viewport: { width, height: width === 375 ? 812 : width === 390 ? 844 : 900 },
        reducedMotion: 'reduce', serviceWorkers: 'block',
      })
      page.setDefaultTimeout(6000)
      let token = ''
      await page.route('**/api/testnet*', async route => {
        const req = route.request()
        let body: Command | undefined = req.method() === 'POST' ? req.postDataJSON() : undefined
        if (body?.action === 'login') {
          token = login(p, body.code) ?? ''
          body = undefined
        }
        const authenticated = identify(p, token)
        if (body) assert.equal(req.headers()['x-quorate-actor'], authenticated)
        const state = await service(db, p, authenticated, id, body)
        await route.fulfill({ json: state })
      })
      await page.goto(`http://localhost:5240/dashboard/testnet/${id}`)
      await page.getByLabel('Access code').fill(`code-${actor}`)
      await commit(page, 'Connect profile')
      await page.getByRole('button', { name: 'Disconnect' }).waitFor()
      return page
    }
    const holder = await open('P02', 375)
    await holder.getByText('Give up my spot', { exact: true }).click()
    await commit(holder, 'Find a replacement')
    await holder.getByText('Your place is still booked').waitFor()
    const substitute = await open('P10', 390)
    await commit(substitute, 'Join the list')
    await click(substitute, 'Review replacement')
    await commit(substitute, 'Pay 8.00 test CKB')
    await drain()
    assert.equal((await view('P10')).admission, undefined)
    const venue = await open('V', 1440)
    await click(venue, 'Review replacement')
    await commit(venue, 'Confirm replacement')
    await substitute.reload()
    await substitute.getByRole('button', { name: 'Open pass' }).waitFor()
    await holder.reload()
    await holder.getByText('Your place was transferred').waitFor()
    assert.equal(await holder.getByRole('button', { name: 'Open pass' }).count(), 0)
    await click(holder, 'Claim 8.00 test CKB')
    await commit(holder, 'Request 8.00 test CKB')
    await drain()
    const receipt = await view('P02')
    assert.equal(receipt.received, '8.00')
    assert.equal(receipt.owed, '0.00')
    for (const page of [holder, substitute, venue]) {
      await page.evaluate(() => document.fonts.ready)
      assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
    }
  })
}
