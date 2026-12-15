import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, webkit } from '@playwright/test'
import { startSigner } from '../apps/web/server/signer/index.ts'
import { rig } from './signer-fixture.ts'
import { secureRig } from './signer-https.ts'

for (const accept of [false, true]) {
  test(`a paired browser can ${accept ? 'approve' : 'refuse'} once and recover the same decision`, async t => {
    const { config, file, make, request, state } = await rig(t)
    const url = make({
      slot: {
        ...request.slot, inventory: {
          mode: 'operator', practice: true, resource: 'practice-field-1',
          timeZone: 'Europe/London', endsAt: new Date(Date.parse(request.slot.startsAt) + 3600000).toISOString(),
        },
      },
    })
    const signer = await startSigner(file)
    const browser = await chromium.launch()
    try {
      const profile = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 375, height: 812 } })
      profile.setDefaultTimeout(4500)
      const page = await profile.newPage()
      await page.goto(url)
      const heading = (name: string) => page.getByRole('heading', { name, exact: true }).waitFor()
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
      await heading('Pair your browser')
      await page.getByLabel('Pairing code').fill(config.pairingCode)
      await click('Pair this browser')
      await heading('Approve hold')
      await page.getByText(/Practice booking/).waitFor()
      assert.equal(state.calls, 0)
      for (const [width, height] of [[375, 812], [390, 844], [760, 880], [1440, 900]]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => document.fonts.ready)
        const fits = await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)
        assert(fits)
      }
      const second = await profile.newPage()
      await second.goto(url)
      await second.getByText(/wallet review is already open/).waitFor()
      await second.close()
      await page.reload()
      await heading('Approve hold')
      const button = accept ? 'Approve 7.20 test CKB' : 'Refuse'
      const outcome = accept ? 'Approval recorded' : 'Payment refused'
      await page.getByRole('button', { name: button, exact: true }).focus()
      await page.keyboard.press('Enter')
      await heading(outcome)
      await page.reload()
      await heading(outcome)
      assert.equal(state.calls, accept ? 1 : 0)
      const unpaired = await browser.newPage()
      await unpaired.goto(url)
      await unpaired.getByText(/originally paired/).waitFor({ timeout: 4500 })
      await unpaired.close()
    } finally {
      await browser.close()
      await signer.stop()
    }
  })
}

for (const engine of [chromium, webkit]) {
  for (const mobile of [true, false]) {
    test(`${engine.name()} ${mobile ? 'phone' : 'desktop'} signs distinct HTTPS decisions and recovers the key`, async t => {
      const browser = await engine.launch()
      t.after(() => browser.close())
      const { make, anotherGame, restart, origin, publicOrigin, state, config } = await secureRig(t)
      const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
      const profile = await browser.newContext({
        viewport, isMobile: mobile, hasTouch: mobile, ignoreHTTPSErrors: true, reducedMotion: 'reduce',
      })
      profile.setDefaultTimeout(6000)
      const first = make()
      const page = await profile.newPage()
      const booking = 'https://booking.invalid/'
      await profile.route(booking, route => route.fulfill({ contentType: 'text/html', body: `<a href="${first}">Open wallet</a>` }))
      await page.goto(booking)
      await page.getByRole('link', { name: 'Open wallet' }).click()
      const heading = (name: string) => page.getByRole('heading', { name, exact: true }).waitFor()
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
      await heading('Pair your browser')
      assert.equal(page.url(), `${publicOrigin}/`)
      await page.getByText(/controls the test funds/).waitFor()
      await page.getByLabel('Pairing code').fill(config.pairingCode)
      await click('Pair this browser')
      await heading('Approve hold')
      await page.evaluate(() => document.fonts.ready)
      assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
      const stored = () => page.evaluate(() => new Promise<{ extractable: boolean; device: string }>((resolve, reject) => {
        const open = indexedDB.open('quorate-local-approval')
        open.onsuccess = () => {
          const db = open.result
          const key = db.transaction('signer').objectStore('signer').get('browser')
          key.onsuccess = () => {
            resolve({ device: key.result.device, extractable: key.result.privateKey.extractable })
            db.close()
          }
          key.onerror = () => reject(key.error)
        }
        open.onerror = () => reject(open.error)
      }))
      const identity = await stored()
      assert.equal(identity.extractable, false)
      await click('Refuse')
      await heading('Payment refused')
      assert.equal(state.calls, 0)
      await restart()
      await page.reload()
      await heading('Payment refused')
      assert.deepEqual(await stored(), identity)
      await page.goto('about:blank')
      const second = anotherGame()
      await page.goto(second)
      await heading('Approve hold')
      await page.reload()
      await heading('Approve hold')
      assert.deepEqual(await stored(), identity)
      await click('Approve 7.20 test CKB')
      await heading('Approval recorded')
      await restart()
      await page.reload()
      await heading('Approval recorded')
      assert.equal(state.calls, 1)
      const foreign = await browser.newPage({ ignoreHTTPSErrors: true })
      foreign.setDefaultTimeout(6000)
      await foreign.goto(second)
      await foreign.getByRole('heading', { name: 'Use your paired browser' }).waitFor()
      await foreign.goto(second.replace(publicOrigin, origin))
      await foreign.getByRole('heading', { name: 'Check the wallet address' }).waitFor()
      await page.goto(booking)
      const blocked = await page.evaluate(async wallet => {
        try {
          await fetch(`${wallet}/review`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Quorate-Wallet': 'v1' }, body: '{}',
          })
          return false
        } catch {
          return true
        }
      }, publicOrigin)
      assert(blocked)
      for (const path of ['/pair', '/review', '/decide']) {
        const res = await profile.request.post(publicOrigin + path, {
          headers: { Origin: new URL(booking).origin, 'Sec-Fetch-Site': 'same-origin', 'X-Quorate-Wallet': 'v1' },
          data: { link: second.split('#')[1], device: identity.device },
        })
        assert.equal(res.status(), 403)
        assert.equal(res.headers()['access-control-allow-origin'], undefined)
        assert.deepEqual(await res.json(), { error: 'SIGNER_ORIGIN' })
      }
      assert.equal(state.calls, 1)
    })
  }
}
