import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command } from '../apps/web/lib/testnet.ts'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { assertCurrentOffer, lookupOffer, makeOffer } from '../apps/web/server/payments/offers.ts'
import { nextPractice } from '../apps/web/server/payments/practice.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

type Offer = Extract<Command, { action: 'offer' }>
const desk = () => ({ ...profile(), operatorDesk: true })
const now = Date.now()
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
const input: Offer = {
  action: 'offer', venue: 'Queen’s Park', resource: 'Field 1', timeZone: 'Europe/London',
  startsAt: at(180), endsAt: at(240), deadline: at(60),
}

test('practice renews expired slots, keeps one run open and never reuses a published offer', async () => {
  const p = profile()
  p.practiceDigest = p.pool
  p.inventory = { mode: 'operator', practice: true, resource: 'Rehearsal', timeZone: 'UTC', endsAt: at(-30) }
  p.slot = { ...p.slot, inventory: p.inventory, deadline: at(-140), startsAt: at(-90) }
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const captain = () => service(db, p, 'P01', null)
  const first = await captain()
  assert(first.offer && first.canCreate && first.slot?.inventory?.practice)
  assert(Date.parse(first.slot.deadline) > now)
  const publish = { action: 'publish' as const, offer: first.offer }
  await assert.rejects(() => service(db, p, 'P01', null, { action: 'create' }), Problem)
  const { game } = await service(db, p, 'P01', null, publish)
  assert(game)
  assert.equal((await captain()).canCreate, false)
  assert.equal(nextPractice(p, await load(db, p), now + 3600000), null)
  await service(db, p, 'V', game.id, { action: 'reject', id: game.id, version: game.version })
  const second = await captain()
  assert(second.offer && second.canCreate && second.offer !== first.offer)
  await assert.rejects(() => service(db, p, 'P01', null, publish), Problem)
  const [existing] = await load(db, p)
  assert.equal(existing.slot.startsAt, first.slot.startsAt)
  assert.equal(existing.inventory?.status, 'released')
  assert.equal(nextPractice({ ...p, operatorDesk: true }, [], now), null)
})

test('only the private venue operator can post an offer and only its captain or venue can read it', async () => {
  const p = desk()
  const practice = { ...p, practiceDigest: 'practice' }
  for (const actor of ['P01', 'P10', '']) await assert.rejects(() => makeOffer(db, p, actor, input, now), Problem)
  await assert.rejects(() => makeOffer(db, { ...p, operatorDesk: false }, 'V', input, now), Problem)
  await assert.rejects(() => makeOffer(db, practice, 'V', input, now), Problem)
  await assert.rejects(() => service(db, p, 'V', null, input), Problem)
  assert.equal(await lookupOffer(db, p), null)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const venue = await service(db, p, 'V', null, { ...input, venue: ' Queen’s  Park ', resource: ' Field  1 ' })
  assert(venue.offer)
  assert.match(venue.offer, /^[0-9a-f]{48}$/)
  assert.deepEqual(venue.slot, {
    venue: input.venue, total: '72.00', startsAt: input.startsAt, deadline: input.deadline,
    inventory: { mode: 'operator', practice: false, resource: 'Field 1', timeZone: input.timeZone, endsAt: input.endsAt },
  })
  assert.equal(venue.canCreate, false)
  const captain = await service(db, p, 'P01', null)
  assert.equal(captain.offer, venue.offer)
  assert.equal(captain.canCreate, true)
  for (const actor of ['P02', 'P10', null]) {
    const view = await service(db, p, actor, null)
    assert.equal(view.offer, undefined)
    assert.equal(view.slot, null)
  }
  assert.equal(await lookupOffer(db, practice), null)
  assert.equal(await lookupOffer(db, desk()), null)
})

test('malformed or out-of-window offers cannot replace the current terms', async () => {
  const p = desk()
  await makeOffer(db, p, 'V', input, now)
  const original = await lookupOffer(db, p)
  const errors: Partial<Offer>[] = [
    { venue: ' ' }, { venue: 'a'.repeat(81) }, { venue: '<script>' }, { venue: 'Hall\n' },
    { resource: '' }, { resource: 'A;B' }, { timeZone: 'America/Unknown' }, { timeZone: '+01:00' },
    { startsAt: at(61) }, { startsAt: at(366 * 1440) }, { startsAt: at(180).replace('Z', '+00:00') },
    { endsAt: at(180) }, { endsAt: at(1621) }, { endsAt: '2027-02-30T19:00:00Z' },
    { deadline: at(0) }, { deadline: at(121) }, { deadline: 'invalid' },
  ]
  for (const invalid of errors) await assert.rejects(() => makeOffer(db, p, 'V', { ...input, ...invalid }, now), Problem)
  const changedPrice = { ...input, total: '0.00' }
  await assert.rejects(() => makeOffer(db, p, 'V', changedPrice, now), Problem)
  assert.deepEqual(await lookupOffer(db, p), original)
  const rows = await db`SELECT id FROM q_venue_offers WHERE pool=${p.pool}`
  assert.equal(rows.length, 1)
})

test('concurrent replacements leave one active offer, retain history and fence stale or expired publications', async () => {
  const p = desk()
  await Promise.all(['A', 'B'].map(resource => makeOffer(db, p, 'V', { ...input, resource }, now)))
  await reconnect()
  const current = await lookupOffer(db, p)
  assert(current)
  const history = await db`SELECT id,actor,resource FROM q_venue_offers WHERE pool=${p.pool}`
  assert.equal(history.length, 2)
  assert(history.every(row => row.actor === 'V'))
  const other = history.find(row => row.id !== current.id)
  assert(other)
  assert.notEqual(other.resource, current.slot.inventory?.resource)
  await db.begin(async tx => {
    await assertCurrentOffer(tx, p.pool, current.id)
    await assert.rejects(() => db.begin(async lock => {
      await lock`SELECT id FROM q_current_offers WHERE pool=${p.pool} FOR UPDATE NOWAIT`
    }), { code: '55P03' })
  })
  await assert.rejects(() => db.begin(tx => assertCurrentOffer(tx, p.pool, other.id)), Problem)
  await assert.rejects(() => db.begin(tx => assertCurrentOffer(tx, desk().pool, current.id)), Problem)
  await db`UPDATE q_venue_offers SET deadline=now() - interval '1 second' WHERE pool=${p.pool} AND id=${current.id}`
  assert.equal(await lookupOffer(db, p), null)
  await assert.rejects(() => db.begin(tx => assertCurrentOffer(tx, p.pool, current.id)), Problem)
})

test('the captain publishes the reviewed offer once and replacement leaves its booking unchanged', async () => {
  const p = desk()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { offer } = await service(db, p, 'V', null, input)
  assert(offer)
  const publish = { action: 'publish', offer } as const
  await assert.rejects(() => service(db, p, 'V', null, publish), Problem)
  await assert.rejects(() => service(db, p, 'P01', null, { action: 'create' }), Problem)
  const { game } = await service(db, p, 'P01', null, publish)
  assert(game?.inventory?.status === 'pending')
  assert.equal(game.inventory.practice, false)
  assert.equal(game.canJoin, false)
  await assert.rejects(() => service(db, p, 'P01', null, publish), Problem)
  const before = await load(db, p, game.id)
  const next = await service(db, p, 'V', null, { ...input, resource: 'Field 2' })
  assert(next.offer && next.offer !== offer)
  await assert.rejects(() => service(db, p, 'P01', null, publish), Problem)
  assert.deepEqual(await load(db, p, game.id), before)
  const held = await service(db, p, 'V', game.id, {
    action: 'grant', id: game.id, version: game.version, attested: true, calendarReference: 'VENUE-101',
  })
  assert.equal(held.game?.inventory?.resource, 'Field 1')
  assert.equal(held.game?.inventory?.status, 'leased')
  assert.equal((await service(db, p, 'P02', game.id)).game?.canJoin, true)
  assert.equal((await service(db, p, 'P01', null)).slot?.inventory?.resource, 'Field 2')
})
