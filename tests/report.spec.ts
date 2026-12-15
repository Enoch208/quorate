import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { VenueReport } from '../apps/web/lib/report'
import type { TestnetView } from '../apps/web/lib/testnet'

const id = 'f'.repeat(48)
const report: VenueReport = {
  asOf: '2099-03-08T18:00:00Z', incomplete: false,
  bookings: [{
    id, venue: 'Riverside', field: 'Pitch one', reference: 'VENUE-1234', state: 'Cancelled',
    zone: 'Africa/Lagos', serviceDay: '2099-03-08', startsAt: '2099-03-08T15:00:00Z', calendar: 'Venue', mixed: false,
    lines: [
      { id: 'leg-1', kind: 'Collection', status: 'Received', amount: '720000000', fee: '0',
        observedAt: '2099-03-07T18:00:00Z', settledOn: '2099-03-07' },
      { id: 'leg-2', kind: 'Reimbursement', status: 'Due', amount: '720000000' },
    ],
  }],
}
const view: TestnetView = {
  actor: 'V', enabled: true, reason: null, canCreate: false, slot: null, game: null, report,
  games: [{ id, venue: 'Riverside', state: 'cancelled', total: '72.00', deadline: '2099-03-08T13:00:00Z', startsAt: '2099-03-08T15:00:00Z' }],
}

for (const [width, height] of [[375, 812], [390, 844], [800, 900], [1440, 900]]) {
  test(`venue dates, details and CSV are read-only at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.route('**/api/testnet*', async route => {
      expect(route.request().method()).toBe('GET')
      await route.fulfill({ json: view })
    })
    await page.goto('/dashboard/testnet')
    await page.getByText('Venue settlement report', { exact: true }).press('Enter')
    await page.getByText(/Riverside · VENUE-1234/).click()
    await expect(page.getByText('Reimbursement · Due', { exact: false })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.getByLabel('From', { exact: true }).fill('2099-03-08')
    await page.getByLabel('To', { exact: true }).fill('2099-03-07')
    await expect(page.getByRole('alert').filter({ hasText: 'Choose an end date' })).toBeVisible()
    await page.getByLabel('To', { exact: true }).fill('2099-03-08')
    await page.getByLabel('Filter by').selectOption('settlement')
    await expect(page.getByText('No verified transfers match these dates.')).toBeVisible()
    await page.getByLabel('From', { exact: true }).fill('2099-03-07')
    const ready = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download CSV' }).click()
    const download = await ready
    expect(download.suggestedFilename()).toBe('quorate-testnet-settlement-2099-03-08.csv')
    const text = await readFile(await download.path(), 'utf8')
    expect(text).toContain('"720000000"')
    expect(text).not.toContain('Reimbursement')
    await page.getByRole('button', { name: 'Reset filters' }).click()
    await expect(page.getByText('Still owed to players')).toBeVisible()
  })
}
