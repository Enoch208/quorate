import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { mandateDraft } from '../apps/web/lib/mandate'
import type { TestnetView } from '../apps/web/lib/testnet'
import { dates, type MandateAgent, type WeeklyCommand, type WeeklyRule, type WeeklyView } from '../apps/web/lib/weekly'
import { testnetChain } from '../apps/web/server/fiber/rpc'
import { approveMandate, issueChallenge, validApprovalKey, verifyMandate } from '../apps/web/server/payments/mandate-signature'

for (const width of [375, 390, 768, 1440]) {
  test(`weekly agent owner signs only reviewed changes and can revoke with the worker offline at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: width === 375 ? 812 : width === 390 ? 844 : 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const address = new URL(baseURL ?? 'http://127.0.0.1:5240')
    address.hostname = '127.0.0.1'
    await page.routeWebSocket(`ws://${address.host}/_next/hmr*`, route => {
      const url = new URL(route.url())
      url.hostname = 'localhost'
      const socket = new WebSocket(url)
      const queue: (string | Buffer)[] = []
      socket.binaryType = 'arraybuffer'
      route.onMessage(message => {
        if (socket.readyState === WebSocket.OPEN) socket.send(message)
        else if (socket.readyState === WebSocket.CONNECTING) queue.push(message)
      })
      socket.onopen = () => { for (const message of queue.splice(0)) socket.send(message) }
      socket.onmessage = event => route.send(typeof event.data === 'string' ? event.data : Buffer.from(event.data))
      socket.onerror = () => route.close()
      route.onClose(() => socket.close())
      page.once('close', () => socket.close())
    })
    await page.route('**/api/**', route => route.abort())
    const id = 'd'.repeat(48)
    const source = { id, practice: true, timeZone: 'Europe/London', payee: 'c'.repeat(66),
      venue: 'Riverside', resource: 'North', captain: 'P01' }
    const slot = { venue: source.venue, startsAt: '2099-03-07T17:00:00Z', deadline: '2099-03-07T16:00:00Z', total: '72.00' }
    const defaults = { mode: 'remind' as const, first: '2099-03-07', from: '16:00', to: '19:00', limit: '7.20', monthly: '36.00' }
    const agent: MandateAgent = {
      actor: 'P03', chainHash: testnetChain, pool: 'a'.repeat(64), origin: address.origin, wallet: 'e'.repeat(66),
    }
    const secret = randomBytes(32)
    const code = 'playwright-only-credential'
    const digest = createHash('sha256').update(code).digest('hex')
    const weekly: WeeklyView = { agent, source, defaults, context: id, version: 0, weeks: [], months: [] }
    const view: TestnetView = {
      enabled: true, actor: agent.actor, reason: null, canCreate: false, slot, weekly, games: [], game: {
        ...slot, id, version: 1, captain: false, count: 0, pendingCount: 0, price: null, nextPrice: null,
        state: 'open', reference: null, canJoin: true, canLeave: false, canClose: false, canCancel: false,
        canConfirm: false, canReject: false, canClaim: false, limit: null, status: 'Not joined',
        held: '0.00', paid: '0.00', released: '0.00', owed: '0.00', received: '0.00',
        totals: { paid: '0.00', received: '0.00', owed: '0.00' }, proofs: [], warning: null,
      },
    }
    const operations: string[] = []
    await page.route('**/api/testnet*', async route => {
      if (route.request().method() === 'POST') {
        const command: WeeklyCommand = route.request().postDataJSON()
        expect(command.action).toBe('weekly')
        expect(command.version).toBe(weekly.version)
        expect(command.data.context).toBe(id)
        const previous: WeeklyRule = weekly.rule ?? {
          ...source, ...defaults, version: 0, status: 'active', skipped: [], recordedAt: new Date().toISOString(),
        }
        const next = mandateDraft(previous, command)
        next.mandate = approveMandate(agent, next, command, secret, digest)
        expect(verifyMandate(agent, next)).toBe(true)
        expect(JSON.stringify(next)).not.toContain(code)
        operations.push(command.operation)
        weekly.rule = next
        weekly.version = next.version
        weekly.weeks = dates(next.first).map(date => ({ date, past: false, matches: [], skipped: next.skipped.includes(date) }))
        weekly.decisions = [{ game: id, date: defaults.first, at: new Date().toISOString(), reason: 'Waiting for the venue' }]
        weekly.statement = {
          versions: [...(weekly.statement?.versions ?? []), next],
          decisions: [...weekly.decisions, ...(weekly.statement?.decisions ?? [])],
          occurrences: [{
            game: id, date: defaults.first, version: 1, limit: '8.00', held: '0.00', outstanding: '0.00',
            paid: '7.20', released: '0.80', owed: '7.20', received: '0.00',
          }],
        }
      }
      if (agent.approvalKey) weekly.challenge = issueChallenge(agent, weekly.version, secret)
      await route.fulfill({ json: view })
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const open = async () => {
      await page.goto(new URL(`/dashboard/testnet/${id}`, address).href)
      await page.locator('summary').filter({ hasText: 'Weekly football' }).press('Enter')
    }
    await open()
    await button('Create approval key').click()
    const field = page.getByLabel('Public approval key')
    await expect(field).toBeVisible()
    const enrollment = await field.inputValue()
    expect(validApprovalKey(enrollment)).toBe(true)
    await open()
    await expect(field).toHaveValue(enrollment)
    expect(await page.evaluate(() => new Promise<boolean>((resolve, reject) => {
      const request = indexedDB.open('quorate-weekly-approvals')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const all = request.result.transaction('keys').objectStore('keys').getAll()
        all.onsuccess = () => resolve(all.result.length === 1 && all.result[0].privateKey.extractable === false)
        all.onerror = () => reject(all.error)
      }
    }))).toBe(true)
    agent.approvalKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey
      .export({ type: 'spki', format: 'der' }).toString('base64url')
    await button('Refresh testnet').click()
    await expect(page.getByText(/doesn’t have the registered key/)).toBeVisible()
    await expect(button('Create approval key')).toHaveCount(0)
    agent.approvalKey = enrollment
    await button('Refresh testnet').click()
    await expect(page.getByText(/Approval key verified for P03/)).toBeVisible()
    await button('Set up weekly football').click()
    await page.getByLabel('Weekly prompt').selectOption('auto')
    await page.getByLabel('Game limit').selectOption('8.00')
    await button('Review schedule').click()
    await expect(page.getByRole('list', { name: 'Six weekly dates' }).locator('li')).toHaveCount(6)
    await expect(page.getByText('48.00 test CKB', { exact: true })).toBeVisible()
    await expect(page.getByText(/operator can access its dedicated balance/)).toBeVisible()
    await button('Sign auto-join schedule').click()
    expect(operations).toEqual([])
    const sign = async (label: string) => {
      await expect(page.locator('.weekly-sign')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await page.locator('.weekly-sign').getByRole('checkbox').check()
      await page.getByLabel('Test wallet access code', { exact: true }).fill(code)
      await button(label).click()
      await expect(page.locator('.weekly-sign')).toHaveCount(0)
    }
    await sign('Sign auto-join schedule')
    await page.getByText('Signed approval receipt', { exact: true }).press('Enter')
    await expect(page.getByText(/Signed terms/)).toBeVisible()
    await page.getByText('Agent history', { exact: true }).press('Enter')
    await expect(page.locator('.weekly').getByText('Waiting for the venue')).toBeVisible()
    await button('Pause').click()
    await sign('Sign and pause')
    await button('Resume').click()
    await sign('Sign and resume')
    await button('Skip 2099-03-14').click()
    await sign('Sign and skip')
    await button('Restore 2099-03-14').click()
    await sign('Sign and restore')
    await button('Edit schedule').click()
    await page.getByLabel('Monthly budget').fill('24.00')
    await button('Review schedule').click()
    await sign('Sign auto-join schedule')
    view.reason = 'The agent is offline.'
    await button('Refresh testnet').click()
    await expect(page.getByText('The agent is offline.', { exact: true })).toBeVisible()
    await expect(page.getByText(/Approval key verified for P03/)).toBeVisible()
    await button('Revoke').click()
    await sign('Sign and revoke')
    await expect(page.getByText('Schedule revoked.')).toBeVisible()
    expect(weekly.rule?.status).toBe('revoked')
    expect(operations).toEqual(['save', 'pause', 'resume', 'skip', 'restore', 'save', 'revoke'])
    await page.getByText('Agent history', { exact: true }).press('Enter')
    const saved = page.waitForEvent('download')
    await button('Download private statement').click()
    const download = await saved
    expect(download.suggestedFilename()).toBe('quorate-weekly-statement.json')
    const text = await readFile(await download.path(), 'utf8')
    const file = JSON.parse(text)
    expect(file.currency).toBe('test CKB')
    expect(file.versions).toEqual(weekly.statement?.versions)
    expect(file.versions.every((rule: WeeklyRule) => verifyMandate(file.agent, rule))).toBe(true)
    expect(file.decisions).toHaveLength(7)
    expect(file.occurrences).toEqual(weekly.statement?.occurrences)
    expect(text).not.toContain(code)
    expect(text).not.toContain(weekly.challenge)
    expect(text.match(/"challenge":/g)).toHaveLength(7)
  })
}
