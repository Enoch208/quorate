import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, type Page } from '@playwright/test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { identify, login, players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 })
const destination = 'http://localhost:5240/dashboard/testnet'

test('prepared profiles publish, join, close, approve and claim in a browser with temporary PostgreSQL and offline wallets', async () => {
  const p = profile()
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const browser = await chromium.launch()
  const open = async (actor: string, url: string) => {
    const page = await browser.newPage({
      viewport: { width: actor === 'P09' ? 375 : 1440, height: 900 },
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(6000)
    let token = ''
    await page.route('**/api/testnet*', async route => {
      const req = route.request()
      const id = new URL(req.url()).searchParams.get('id')
      let body: Command | undefined = req.method() === 'POST' ? req.postDataJSON() : undefined
      if (body?.action === 'login') {
        token = login(p, body.code) ?? ''
        body = undefined
      }
      const user = identify(p, token)
      if (body) assert.equal(req.headers()['x-quorate-actor'], user)
      const view = await service(db, p, user, id, body)
      await route.fulfill({ json: view })
    })
    await page.goto(url)
    await page.getByLabel('Access code').fill(`code-${actor}`)
    await click(page, 'Connect profile')
    await page.getByRole('button', { name: 'Disconnect' }).waitFor()
    return page
  }
  const decide = async (page: Page, review: string, commit: string) => {
    await click(page, review)
    const response = page.waitForResponse(r => r.url().includes('/api/testnet') && r.request().method() === 'POST')
    await click(page, commit)
    assert.equal((await response).status(), 200)
  }
  try {
    const captain = await open('P01', destination)
    await click(captain, 'Publish testnet invitation')
    await captain.waitForURL(/testnet\/[a-f0-9]{48}$/)
    const url = captain.url()
    const id = url.slice(-48)
    const run = async () => {
      for (let i = 0; i < 180; i++) if (!(await tick(db, p, w.port, id))) return
      throw new Error('Payment queue failed to drain')
    }
    await captain.getByRole('radio', { name: /9[.]00/ }).check()
    await decide(captain, 'Review hold', 'Hold up to 9.00 test CKB')
    for (const actor of players.slice(1, 8)) {
      const { game } = await service(db, p, actor, id)
      assert(game)
      await service(db, p, actor, id, { action: 'join', id, limit: '9.00', version: game.version })
    }
    await run()
    await captain.reload()
    await decide(captain, 'Close joining', 'Close and collect')
    await run()
    const venue = await open('V', url)
    await decide(venue, 'Review reservation', 'Confirm reservation')
    const ninth = await open('P09', url)
    await decide(ninth, 'Review queue', 'Queue at 7.20 test CKB')
    const tenth = await open('P10', url)
    await decide(tenth, 'Review payment', 'Join for 7.20 test CKB')
    await run()
    await venue.reload()
    await decide(venue, 'Review extra places', 'Confirm extra places')
    await captain.reload()
    await decide(captain, 'Claim 1.80 test CKB', 'Request 1.80 test CKB')
    await run()
    await captain.reload()
    await captain.getByRole('heading', { name: 'Refund received' }).waitFor()
    const { game } = await service(db, p, 'P01', id)
    assert.equal(game?.received, '1.80')
    assert.equal(game.totals.owed, '12.60')
    assert.equal(game.count, 10)
  } finally {
    await browser.close()
  }
})
