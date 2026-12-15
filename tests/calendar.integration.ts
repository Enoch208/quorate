import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { venueStatus } from '../apps/web/server/payments/venue-status.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const hold = 'Staff-Hold-031'
const booking = 'Riverside-BOOK-871'

for (const booked of [true, false]) test(`operator audit after a paid ${booked ? 'booking' : 'decline'}`, async () => {
  const fixture = profile()
  const p = { ...fixture, slot: null, operatorDesk: true }
  const w = wallets()
  const status = () => venueStatus(db, p)
  const step = async () => (await status()).games[0]?.step
  await assert.rejects(venueStatus(db, fixture))
  await assert.rejects(venueStatus(db, { ...p, practiceDigest: 'practice' }))
  assert.deepEqual(await status(), { calendar: 'manual', workerReady: false, offer: 'none', games: [] })
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { venue, deadline, startsAt } = fixture.slot
  const propose = () => service(db, p, 'V', null, {
    action: 'offer', venue, resource: booked ? 'Offline approve' : 'Offline decline', timeZone: 'UTC', startsAt, deadline,
    endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  })
  const { offer } = await propose()
  assert(offer)
  assert.equal((await status()).offer, 'awaiting-captain')
  const { game } = await service(db, p, 'P01', null, { action: 'publish', offer })
  assert(game)
  const { id } = game
  assert.equal((await status()).offer, 'published')
  await propose()
  assert.equal((await status()).offer, 'unavailable')
  assert.equal(await step(), 'block-on-calendar')
  const version = async () => (await load(db, p, id))[0].version
  const drain = async () => {
    for (let i = 0; i < 150; i++) if (!await tick(db, p, w.port, id)) return
    assert.fail('Pending test receipts')
  }
  await service(db, p, 'V', id, {
    id, action: 'grant', attested: true, version: game.version, calendarReference: hold,
  })
  assert.equal(await step(), 'joining-open')
  await db`UPDATE q_venue_slots SET granted_at=granted_at-interval '1 second' WHERE game=${id}`
  await assert.rejects(status(), Problem)
  await assert.rejects(service(db, p, 'P01', id, { id, action: 'join', limit: '9.00', version: await version() }), Problem)
  await db`UPDATE q_venue_slots SET granted_at=granted_at+interval '1 second' WHERE game=${id}`
  for (const actor of players.slice(0, 8))
    await service(db, p, actor, id, { id, action: 'join', limit: '9.00', version: await version() })
  await drain()
  await service(db, p, 'P01', id, { id, action: 'close', version: await version() })
  assert.equal(await step(), 'await-reconciliation')
  await drain()
  assert.equal(await step(), 'start-calendar-check')
  await db`UPDATE q_payments SET observed=observed-interval '1 second' WHERE game=${id}`
  await assert.rejects(status(), Problem)
  await assert.rejects(service(db, p, 'V', id, { id, action: 'confirm', version: await version() }), Problem)
  await db`UPDATE q_payments SET observed=observed+interval '1 second' WHERE game=${id}`
  const review = await service(db, p, 'V', id, { id, action: 'confirm', version: await version() })
  const request = review.game?.inventory?.review?.request
  assert(request)
  await reconnect()
  assert.equal(await step(), 'verify-original-hold')
  await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
  assert.equal((await status()).workerReady, false)
  await service(db, p, 'V', id, {
    id, action: 'confirm', version: await version(),
    calendar: { request, hold, booking: booked ? booking : null, attested: true },
  })
  const before = await load(db, p, id)
  const result = await status()
  assert.equal(result.games[0].step, booked ? 'booking-recorded' : 'released')
  assert.equal(result.games[0].review, booked ? 'booked' : 'declined')
  for (const secret of [id, offer, request, hold, booking, p.pool, venue, 'P01'])
    assert(!JSON.stringify(result).includes(secret))
  assert.deepEqual(await load(db, p, id), before)
  if (booked) {
    await db`UPDATE q_workers SET ready=true, heartbeat=now() WHERE pool=${p.pool}`
    for (const actor of ['P09', 'P10'])
      await service(db, p, actor, id, { id, action: 'join', limit: '7.20', version: await version() })
    await drain()
    assert.equal(await step(), 'review-amendment')
    await service(db, p, 'V', id, { id, action: 'confirm', version: await version() })
    assert.equal(await step(), 'booking-recorded')
    await service(db, p, 'V', id, { id, action: 'cancel', version: await version() })
    assert.equal(await step(), 'cancelled')
  }
  await db`UPDATE q_payments SET principal=principal+1 WHERE game=${id}`
  await assert.rejects(status())
  await db`UPDATE q_payments SET principal=principal-1 WHERE game=${id}`
  await db`UPDATE q_journal SET actor='P01' WHERE game=${id} AND command='confirm'`
  await assert.rejects(status())
})

async function setup(resource: string, start = Date.now() + 7_200_000) {
  const p = profile()
  const w = wallets()
  p.inventory = {
    mode: 'operator', resource, timeZone: 'Europe/London', practice: false,
    endsAt: new Date(start + 3_600_000).toISOString(),
  }
  p.slot = { ...p.slot, inventory: p.inventory, startsAt: new Date(start).toISOString() }
  await db`INSERT INTO q_workers VALUES(${p.pool}, now(), true)`
  const { game } = await service(db, p, 'P01', null, { action: 'create' })
  assert(game)
  const { id } = game
  async function view(actor: string, command?: Command) {
    const g = (await service(db, p, actor, id, command)).game
    assert(g)
    return g
  }
  const act = async (actor: string, action: 'join' | 'close' | 'claim' | 'confirm' | 'reject' | 'cancel', limit?: string) =>
    view(actor, { id, action, version: (await view(actor)).version, limit })
  const grant = (ref: string) => view('V', {
    action: 'grant', version: game.version, calendarReference: ref, attested: true, id,
  })
  const drain = async () => {
    for (let i = 0; i < 200; i++) if (!(await tick(db, p, w.port, id))) return
    assert.fail('The simulated transfers did not reach a resting state.')
  }
  const close = async () => {
    await grant(hold)
    for (const player of players.slice(0, 8)) await act(player, 'join', '9.00')
    await drain()
    await act('P01', 'close')
  }
  const begin = async () => {
    await close()
    await drain()
    await assert.rejects(act('P01', 'confirm'), Problem)
    const result = await act('V', 'confirm')
    const review = result.inventory?.review
    assert(review?.request && review.status === 'checking')
    const request = review.request
    const decision = (reference: string | null): Command => ({
      id, action: 'confirm', version: result.version, calendar: { request, hold, booking: reference, attested: true },
    })
    return { decision, request }
  }
  return { p, w, id, act, begin, close, view, grant, drain }
}

test('F16 uncertain commitment blocks resale, passes and refunds until staff recheck the original hold', async t => {
  const { p, id, begin, view, act, drain, w } = await setup('F16-unknown')
  const { decision, request } = await begin()
  const pending = await view('P03')
  assert.equal(pending.inventory?.review?.status, 'checking')
  assert.equal(pending.inventory?.review?.request, undefined)
  assert.equal(pending.inventory?.calendarReference, undefined)
  assert.equal(pending.reference, null)
  assert.equal(pending.admission, undefined)
  assert.equal(pending.totals.owed, '0.00')
  assert.equal(pending.totals.paid, '72.00')
  assert.equal((await view('V')).canReject, false)
  await assert.rejects(act('V', 'reject'), Problem)
  await assert.rejects(act('V', 'cancel'), Problem)
  await assert.rejects(act('V', 'confirm'), Problem)
  await assert.rejects(view('P01', decision(booking)), Problem)
  for (const patch of [{ request: '0'.repeat(32) }, { hold: 'Another calendar' }, { booking: 'bad\nref' },
    { attested: false }, { extra: true }]) {
    const command = decision(booking)
    assert(command.action === 'confirm')
    await assert.rejects(view('V', { ...command, calendar: { ...command.calendar, ...patch } } as Command), Problem)
  }
  await reconnect()
  const collision = await setup('F16-unknown', Date.parse(p.slot.startsAt) + 60_000)
  await assert.rejects(collision.grant('Different block'), /overlapping/)
  const later = Date.parse(p.slot.startsAt) + 10
  t.mock.method(Date, 'now', () => later)
  await drain()
  assert.equal((await view('V')).inventory?.review?.request, request)
  assert.equal((await view('P03')).canClaim, false)
  assert.equal((await load(db, p, id))[0].engine.legs.filter(l => l.kind !== 'hold').length, 0)
  assert.equal(w.paid.size, 24)
  const inbox = async () => (await service(db, p, 'V', id)).inbox?.messages.filter(item => item.kind === 'decision')
  assert.equal((await inbox())?.length, 1)
  const result = await view('V', decision(booking))
  assert.equal(result.state, 'booked')
  assert.deepEqual(await inbox(), [])
  assert.equal(result.reference, booking)
  assert.equal(result.inventory?.calendarReference, hold)
  assert.equal(result.inventory?.review?.status, 'booked')
  const player = await view('P03')
  assert.equal(player.reference, booking)
  assert.equal(player.inventory?.calendarReference, undefined)
  assert(player.admission?.role === 'player' && player.admission.pass)
  assert.equal((await view('P09')).reference, null)
  await reconnect()
  assert.equal((await view('V', decision(booking))).version, result.version)
  await assert.rejects(view('V', decision(null)), Problem)
  const journal = await db`SELECT * FROM q_journal WHERE game=${id} AND command='confirm'`
  assert.equal(journal.length, 2)
  assert.equal((await view('P03')).totals.owed, '0.00')
})

test('F16 a checked calendar refusal creates exactly one claim per payer and preserves the decision on retry', async t => {
  const { begin, view, act, drain, w } = await setup('F16-decline')
  const { decision } = await begin()
  const expiry = (await view('V')).inventory?.expiresAt
  assert(expiry)
  t.mock.method(Date, 'now', () => Date.parse(expiry) + 1)
  await drain()
  assert.equal((await view('P01')).totals.received, '0.00')
  const rejected = await view('V', decision(null))
  assert.equal(rejected.state, 'rejected')
  assert.equal(rejected.inventory?.status, 'released')
  assert.equal(rejected.inventory.review?.status, 'declined')
  assert.equal(rejected.totals.owed, '72.00')
  assert.equal(rejected.totals.received, '0.00')
  assert.equal((await view('P01')).admission, undefined)
  assert.equal((await view('V', decision(null))).version, rejected.version)
  await assert.rejects(view('V', decision(booking)), Problem)
  for (const actor of players.slice(0, 8)) await act(actor, 'claim')
  await drain()
  await reconnect()
  assert.equal((await view('V', decision(null))).totals.owed, '0.00')
  assert.equal((await view('P01')).totals.received, '72.00')
  assert.equal(w.paid.size, 32)
  await assert.rejects(act('P01', 'claim'), Problem)
})

test('F16 a partial payment can never start calendar confirmation and only paid legs are reimbursed', async t => {
  const { p, id, close, act, view, drain, w } = await setup('F16-partial')
  await close()
  await tick(db, p, w.port, id)
  assert.equal(w.paid.size, 1)
  await assert.rejects(act('V', 'confirm'), Problem)
  const expiry = (await view('V')).inventory?.expiresAt
  assert(expiry)
  t.mock.method(Date, 'now', () => Date.parse(expiry) + 1)
  await drain()
  const result = await view('V')
  assert.equal(result.state, 'rejected')
  assert.equal(result.inventory?.review, undefined)
  assert.equal(result.admission, undefined)
  assert.equal(result.totals.paid, result.totals.owed)
  assert.equal(w.paid.size, 1)
  assert.equal(w.released.size, 23)
  for (const actor of players) if ((await view(actor)).canClaim) await act(actor, 'claim')
  await drain()
  assert.equal((await view('P01')).totals.received, result.totals.paid)
  assert.equal(w.paid.size, 2)
})

test('F16 conflicting staff results commit once and inconsistent calendar or wallet records fail closed', async () => {
  const { id, begin, view } = await setup('F16-race')
  const { decision } = await begin()
  await db`UPDATE q_payments SET principal=principal+1 WHERE game=${id}`
  await assert.rejects(view('V', decision(booking)), Problem)
  await db`UPDATE q_payments SET principal=principal-1 WHERE game=${id}`
  const results = await Promise.allSettled([view('V', decision(booking)), view('V', decision(null))])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const actual = await view('P01')
  assert(actual.state === 'booked' || actual.state === 'rejected')
  assert.equal(actual.totals.owed, actual.state === 'booked' ? '0.00' : '72.00')
  assert.equal(!!actual.admission, actual.state === 'booked')
  await db`UPDATE q_venue_slots SET review=NULL WHERE game=${id}`
  await assert.rejects(view('P01'), Problem)
  await assert.rejects(view('V'), Problem)
})
