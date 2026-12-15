import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command, VenueCalendar } from '../apps/web/lib/testnet.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const kickoff = Date.now() + 7_200_000

async function setup(resource: string, start = kickoff, practice = true) {
  const p = profile()
  const w = wallets()
  const inventory: VenueCalendar = {
    mode: 'operator', resource, timeZone: 'Europe/London', practice, endsAt: new Date(start + 3_600_000).toISOString(),
  }
  p.inventory = inventory
  p.slot = { ...p.slot, inventory, venue: `Private pitch ${resource}`, startsAt: new Date(start).toISOString() }
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { game } = await service(db, p, 'P01', null, { action: 'create' })
  assert(game?.inventory?.status === 'pending')
  const { id } = game
  const view = async (actor = 'P01') => {
    const data = await service(db, p, actor, id)
    assert(data.game)
    return data.game
  }
  const grant = async (calendarReference: string, actor = 'V') => {
    const { version } = await view(actor)
    return service(db, p, actor, id, { action: 'grant', id, version, calendarReference, attested: true })
  }
  const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) => {
    const { version } = await view(actor)
    await service(db, p, actor, id, { id, version, action, limit })
  }
  const drain = async () => {
    for (let i = 0; i < 250; i++) if (!(await tick(db, p, w.port, id))) return
    throw new Error('Inventory test did not reach a resting state.')
  }
  const close = async () => {
    for (const player of players.slice(0, 8)) await act(player, 'join', '9.00')
    await drain()
    await act('P01', 'close')
  }
  const calendar = async () => {
    const [row] = await db`SELECT * FROM q_venue_slots WHERE game=${id}`
    return row
  }
  return { id, p, w, view, grant, act, drain, close, calendar }
}

test('only an authenticated venue can grant a blocked slot and permit holds', async () => {
  const { id, p, grant, act, view, w, drain, calendar } = await setup('Grant test', kickoff, false)
  assert.equal((await view()).canJoin, false)
  assert.equal((await view('V')).inventory?.canGrant, true)
  await assert.rejects(() => grant('REF-01', 'P01'))
  await assert.rejects(() => grant('   '))
  await assert.rejects(() => grant('calendar\nreference'))
  await assert.rejects(() => act('P01', 'join', '9.00'))
  await assert.rejects(() => act('P01', 'close'))
  assert.equal(w.calls.size, 0)
  assert.equal(await calendar(), undefined)
  const version = (await view('V')).version
  await assert.rejects(() => service(db, p, 'V', id, {
    action: 'grant', version, id, attested: JSON.parse('false'), calendarReference: 'REF-01',
  }))
  await grant('REF-01')
  await assert.rejects(() => service(db, p, 'V', id, { action: 'grant', version, id, attested: true, calendarReference: 'REF-01' }))
  assert.equal((await view('V')).inventory?.calendarReference, 'REF-01')
  assert.equal((await view()).inventory?.calendarReference, undefined)
  assert.equal((await view()).reference, null)
  assert.equal((await view()).canJoin, true)
  await act('P01', 'join', '7.20')
  await drain()
  await act('V', 'reject')
  await drain()
  assert.equal((await calendar()).status, 'released')
  assert.equal((await view()).released, '7.20')
  assert.equal(w.paid.size, 0)
})

test('concurrent overlapping leases conflict across installations while adjoining slots can be booked', async () => {
  const a = await setup('Riverside / Field 1')
  const b = await setup('riverside / FIELD 1', kickoff + 60_000)
  const adjacent = await setup('Riverside / Field 1', kickoff + 3_660_000)
  const race = await Promise.allSettled([a.grant('INV-A'), b.grant('INV-B')])
  assert.equal(race.filter(x => x.status === 'fulfilled').length, 1)
  const [first, other] = race[0].status === 'fulfilled' ? [a, b] : [b, a]
  assert.equal((await other.view()).inventory?.status, 'pending')
  assert.equal(await other.calendar(), undefined)
  await adjacent.grant('INV-C')
  await first.act('P01', 'cancel')
  await other.grant('INV-D')
  assert.notEqual((await first.calendar()).fence, (await other.calendar()).fence)
  assert.equal((await other.view()).canJoin, true)
  await assert.rejects(() => first.act('V', 'confirm'))
  await assert.rejects(() => first.grant('INV-E'))
})

test('venue confirmation and late amendments retain a single calendar reference through recovery', async () => {
  const { id, p, grant, view, act, drain, close, calendar } = await setup('Confirm and amend')
  await grant('MATCH-101')
  await close()
  await assert.rejects(() => act('V', 'confirm'))
  await drain()
  const version = (await view('V')).version
  await act('V', 'confirm')
  await reconnect()
  await assert.rejects(() => service(db, p, 'V', id, { id, version, action: 'confirm' }))
  assert.equal((await view()).reference, 'MATCH-101')
  assert.equal((await calendar()).roster, 8)
  assert.equal((await view('P10')).reference, null)
  await act('P09', 'join', '7.20')
  await act('P10', 'join', '7.20')
  await drain()
  assert.equal((await view('P10')).reference, null)
  await act('V', 'confirm')
  const row = await calendar()
  assert.equal(row.roster, 10)
  assert.equal(row.amendments, 1)
  assert.equal(row.calendar_reference, 'MATCH-101')
  assert.equal((await view('P10')).reference, 'MATCH-101')
  assert.equal((await view()).totals.owed, '14.40')
  await act('V', 'cancel')
  assert.equal((await calendar()).status, 'cancelled')
  assert.equal((await view()).reference, null)
  assert.equal((await view()).totals.owed, '86.40')
  await assert.rejects(() => act('V', 'confirm'))
})

test('an expired lease stops collection and creates claims only for verified charges', async t => {
  const { id, p, w, grant, close, calendar, drain, view, act } = await setup('Expiring lease')
  await grant('EXP-012')
  await close()
  assert(await tick(db, p, w.port, id))
  assert.equal(w.paid.size, 1)
  const [g] = await load(db, p, id)
  assert(g.inventory)
  const late = Date.parse(g.inventory.expiresAt) + 1
  t.mock.method(Date, 'now', () => late)
  await drain()
  const result = await view()
  assert.equal(result.state, 'rejected')
  assert.equal(result.reference, null)
  assert.equal(w.paid.size, 1)
  assert.equal(w.released.size, 23)
  assert.equal((await calendar()).status, 'released')
  assert.equal(result.totals.owed, result.totals.paid)
  await assert.rejects(() => act('V', 'confirm'))
  for (const player of players) if ((await view(player)).canClaim) await act(player, 'claim')
  await drain()
  assert.equal((await view()).totals.owed, '0.00')
  assert.equal((await view()).totals.received, result.totals.paid)
})

test('the deadline worker never collects an ungranted slot or confirms after lease expiry', async t => {
  const ungranted = await setup('No licence')
  const expiring = await setup('Awaiting confirmation')
  await expiring.grant('CAL-034')
  await expiring.close()
  await expiring.drain()
  assert.equal((await expiring.view('V')).canConfirm, true)
  const [g] = await load(db, expiring.p, expiring.id)
  assert(g.inventory)
  const late = Date.parse(g.inventory.expiresAt)
  t.mock.method(Date, 'now', () => late)
  await assert.rejects(() => expiring.act('V', 'confirm'))
  await ungranted.drain()
  await expiring.drain()
  assert.equal((await ungranted.view()).inventory?.status, 'released')
  assert.equal(ungranted.w.calls.size, 0)
  assert.equal((await expiring.view()).totals.owed, '72.00')
  assert.equal((await expiring.calendar()).status, 'released')
  assert.equal((await expiring.view()).reference, null)
})

test('a superseded fence prevents collection and leaves the transaction unmodified', async () => {
  const { id, p, w, view, act, grant, calendar } = await setup('Fence validation')
  await grant('AUTH-101')
  const [saved] = await load(db, p, id)
  assert(saved.inventory)
  const current = await calendar()
  saved.inventory.fence = String(BigInt(current.fence) + 1n)
  await db`UPDATE q_games SET data=${JSON.stringify(saved)} WHERE id=${id}`
  await assert.rejects(() => act('P01', 'join', '7.20'), /calendar hold changed/)
  assert.equal((await view()).proofs.length, 0)
  assert.equal(w.calls.size, 0)
})
