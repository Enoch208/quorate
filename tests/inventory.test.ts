import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame } from '../apps/web/server/payments/booking.ts'
import { canCollectInventory, initialInventory, inventoryConfig } from '../apps/web/server/payments/inventory.ts'
import { profile } from './wallet-fixture.ts'

const slot = {
  venue: 'Private venue',
  deadline: '2030-02-01T17:00:00.000Z',
  startsAt: '2030-02-01T19:00:00.000Z',
  total: '72.00',
}
const config = {
  mode: 'operator',
  resource: 'Riverside / Pitch 1',
  timeZone: 'Europe/London',
  endsAt: '2030-02-01T20:00:00.000Z',
  practice: false,
} as const

test('inventory requires explicit calendar mode, practice choice, resource and valid UTC interval', () => {
  assert.equal(inventoryConfig(undefined, slot), undefined)
  for (const invalid of [
    null,
    { ...config, mode: 'external' },
    { ...config, practice: undefined },
    { ...config, practice: 'false' },
    { ...config, resource: ' ' },
    { ...config, resource: 'Field\nA' },
    { ...config, timeZone: 'Not/Real' },
    { ...config, timeZone: '+0100' },
    { ...config, endsAt: slot.startsAt },
    { ...config, endsAt: '2030-02-01T20:00:00' },
    { ...config, endsAt: '2030-02-31T20:00:00Z' },
  ]) assert.throws(() => inventoryConfig(invalid, slot))
  assert.throws(() => inventoryConfig(config, { ...slot, deadline: '2030-02-01T18:59:59Z' }))
  assert.deepEqual(inventoryConfig({ ...config, resource: ' Riverside /  Pitch 1  ' }, slot), config)
})

test('only a fenced lease with sufficient time may collect before venue confirmation', () => {
  const g = createGame(profile(), 'P01')
  g.slot = slot
  g.inventory = initialInventory(config, slot)
  assert(g.inventory)
  const expiry = Date.parse(g.inventory.expiresAt)
  assert.equal(expiry, Date.parse(slot.deadline) + 600_000)
  assert.equal(canCollectInventory(g, expiry - 120_000), false)
  g.inventory.status = 'leased'
  g.inventory.calendarReference = 'CAL-001'
  assert.equal(canCollectInventory(g, expiry - 120_000), false)
  g.inventory.fence = '1'
  assert.equal(canCollectInventory(g, expiry - 120_000), true)
  assert.equal(canCollectInventory(g, expiry - 60_000), false)
  g.inventory.status = 'booked'
  assert.equal(canCollectInventory(g, expiry + 60_000), false)
  g.reference = 'CAL-001'
  assert.equal(canCollectInventory(g, expiry + 60_000), true)
  assert.equal(canCollectInventory(g, Date.parse(slot.startsAt)), false)
})
