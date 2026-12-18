import { isDeepStrictEqual } from 'node:util'
import type postgres from 'postgres'
import { validId } from './booking.ts'
import { validReference } from './calendar.ts'
import { verifiedCollection, verifyCalendar, verifyHold } from './calendar-store.ts'
import { digest, type Profile, readProfile } from './config.ts'
import { canCollectInventory, initialInventory } from './inventory.ts'
import { check, decode, latest, type RecordGame } from './journal.ts'
import { lookupOffer } from './offers.ts'
import { validPrice } from './price.ts'
import { connect, type DB, slotKey } from './store.ts'

type Tx = postgres.TransactionSql

function requireMatch(value: unknown): asserts value {
  if (!value) throw new Error('Check the original operator offer, calendar and settlement records.')
}

// Use the first review's roster. Later admissions, replacements and refunds must
// not change what the operator agreed to when the calendar check started.
async function collection(tx: Tx, p: Profile, g: RecordGame, original: RecordGame) {
  requireMatch(original.engine.state === 'funded')
  for (const leg of await verifiedCollection(tx, g, original)) {
    const attempt = latest(g, leg)
    requireMatch(attempt)
    check(p, g, leg, attempt)
  }
}

export async function inspectVenueGame(tx: Tx, p: Profile, g: RecordGame, now: number) {
  const { inventory: i, slot, engine } = g
  const terms = slot.inventory
  requireMatch(i && terms?.practice === false && terms.mode === 'operator' && i.practice === false &&
    i.mode === terms.mode && i.resource === terms.resource && i.timeZone === terms.timeZone && i.endsAt === terms.endsAt &&
    i.expiresAt === initialInventory(terms, slot)?.expiresAt && validPrice(p, g, now) && g.owner === 'P01')
  const [offer] = await tx`SELECT o.id FROM q_journal j JOIN q_venue_offers o
    ON o.pool=${p.pool} AND o.id=j.changes::jsonb->>'offer'
    WHERE j.game=${g.id} AND j.revision=0 AND j.command='create' AND j.actor='P01'
      AND j.changes::jsonb - 'offer' = ${JSON.stringify(slot)}::text::jsonb AND o.actor='V'
      AND o.venue=${slot.venue} AND o.price=${slot.total} AND o.resource=${i.resource}
      AND o.time_zone=${i.timeZone} AND o.starts_at=${slot.startsAt} AND o.ends_at=${i.endsAt}
      AND o.deadline=${slot.deadline}`
  requireMatch(offer)
  if (!i.fence) {
    const [unexpected] = await tx`SELECT game FROM q_venue_slots WHERE game=${g.id}`
    requireMatch(!unexpected && !g.reference && !i.review && !i.calendarReference && !engine.legs.length &&
      (i.status === 'pending' || i.status === 'released'))
  } else {
    const grants = await tx`SELECT changes FROM q_journal WHERE game=${g.id} AND actor='V' AND command='grant'`
    requireMatch(grants.length === 1 && validReference(i.calendarReference))
    const granted = decode(grants[0].changes).inventory
    requireMatch(i.grantedAt && Date.parse(i.grantedAt) < Date.parse(slot.deadline) && isDeepStrictEqual(granted, {
      ...initialInventory(terms, slot), status: 'leased', fence: i.fence,
      calendarReference: i.calendarReference, grantedAt: i.grantedAt,
    }))
    if (i.review) {
      await verifyCalendar(tx, g)
      const decisions = await tx`SELECT changes FROM q_journal WHERE game=${g.id}
        AND command='confirm' AND actor='V' ORDER BY revision LIMIT 2`
      const pending = i.review.status === 'checking'
      requireMatch(decisions.length === (pending ? 1 : 2))
      const first = decode(decisions[0].changes)
      requireMatch(first.inventory?.review?.status === 'checking' && first.inventory.review.request === i.review.request &&
        first.inventory.review.startedAt === i.review.startedAt && first.inventory.fence === i.fence &&
        first.inventory.calendarReference === i.calendarReference && Date.parse(i.review.startedAt) < Date.parse(i.expiresAt))
      await collection(tx, p, g, first)
      if (!pending) {
        const decided = decode(decisions[1].changes)
        requireMatch(isDeepStrictEqual(decided.inventory?.review, i.review) && decided.reference === g.reference &&
          (i.review.status === 'declined' || (i.review.status === 'booked' && validReference(g.reference))))
      }
    } else {
      requireMatch(!g.reference && i.status !== 'booked' && i.status !== 'cancelled')
      await verifyHold(tx, g)
    }
  }
  if (i.review?.status === 'checking') return 'verify-original-hold'
  if (i.status === 'cancelled' || i.status === 'released') return i.status
  if (i.status === 'booked') return engine.state === 'admission-funded' ? 'review-amendment' : 'booking-recorded'
  if (engine.state === 'funded' && now < Date.parse(i.expiresAt) &&
    engine.legs.every(leg => leg.status === 'paid' || leg.status === 'released')) {
    await collection(tx, p, g, g)
    return 'start-calendar-check'
  }
  if (engine.state !== 'open' || now >= Date.parse(slot.deadline)) return 'await-reconciliation'
  if (i.status === 'pending') return 'block-on-calendar'
  return canCollectInventory(g, now) ? 'joining-open' : 'await-reconciliation'
}

export async function venueStatus(db: DB, p: Profile) {
  requireMatch(p.operatorDesk === true && !p.practiceDigest && !p.slot && !p.inventory)
  return db.begin('isolation level repeatable read read only', async tx => {
    const [clock] = await tx`SELECT now() AS instant, EXISTS(SELECT 1 FROM q_workers
      WHERE pool=${p.pool} AND ready AND heartbeat > now() - interval '45 seconds') AS ready`
    const current = await lookupOffer(tx, p)
    const rows = await tx`SELECT id, slot, data FROM q_games WHERE pool=${p.pool} ORDER BY changed DESC`
    const games = []
    for (const row of rows) {
      const g = decode(row.data)
      requireMatch(validId(g.id) && g.id === row.id && g.pool === p.pool &&
        row.slot === slotKey({ ...p, slot: g.slot, inventory: g.slot.inventory }))
      const step = await inspectVenueGame(tx, p, g, clock.instant.getTime())
      games.push({ run: digest(g.id).slice(0, 12), step, review: g.inventory?.review?.status ?? null })
    }
    let offer = 'none'
    if (current) {
      const key = slotKey({ ...p, slot: current.slot, inventory: current.slot.inventory })
      const [lease] = await tx`SELECT EXISTS(SELECT FROM q_journal j WHERE g.pool=${p.pool} AND j.game=g.id
        AND j.revision=0 AND j.changes::jsonb->>'offer'=${current.id}) AS published FROM q_games g WHERE g.slot=${key}`
      offer = !lease ? 'awaiting-captain' : lease.published ? 'published' : 'unavailable'
    }
    return { calendar: 'manual', workerReady: Boolean(clock.ready), offer, games }
  })
}

async function main() {
  requireMatch(process.argv.length === 2)
  const p = readProfile()
  requireMatch(p.operatorDesk)
  const db = connect(p.database)
  try {
    process.stdout.write(`${JSON.stringify(await venueStatus(db, p))}\n`)
  } finally {
    await db.end()
  }
}

if (import.meta.main) main().catch(() => {
  process.stderr.write('Venue check incomplete. Verify the private operator profile, database and original records.\n')
  process.exitCode = 1
})
