import type postgres from 'postgres'
import { Problem } from './booking.ts'
import { bookingReference } from './calendar.ts'
import { resourceId, verifiedCollection } from './calendar-store.ts'
import type { Inventory } from './inventory.ts'
import type { RecordGame } from './journal.ts'

type Transaction = postgres.TransactionSql

export async function migrateInventory(tx: Transaction) {
  await tx`CREATE EXTENSION IF NOT EXISTS btree_gist`
  await tx`CREATE TABLE IF NOT EXISTS q_venue_slots (
    game text PRIMARY KEY REFERENCES q_games(id),
    fence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    resource text NOT NULL,
    period tstzrange NOT NULL CHECK (NOT isempty(period)),
    local_zone text NOT NULL,
    price text NOT NULL,
    calendar_reference text NOT NULL,
    granted_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('leased','booked','released','cancelled')),
    amendments integer NOT NULL DEFAULT 0,
    roster integer NOT NULL DEFAULT 0,
    changed timestamptz NOT NULL DEFAULT now(),
    CHECK (granted_at < expires_at AND expires_at <= lower(period)),
    UNIQUE(resource,calendar_reference),
    EXCLUDE USING gist (resource WITH =, period WITH &&) WHERE (status IN ('leased','booked')))`
  await tx`ALTER TABLE q_venue_slots ADD COLUMN IF NOT EXISTS review jsonb`
  await tx`CREATE UNIQUE INDEX IF NOT EXISTS q_venue_confirmed_reference ON q_venue_slots
    (resource,COALESCE(review->>'booking',calendar_reference))`
  await tx`CREATE UNIQUE INDEX IF NOT EXISTS q_venue_review_request ON q_venue_slots ((review->>'request'))`
}

const mismatch = () => new Problem('The calendar hold changed. Refresh the booking before continuing.')

async function grantSlot(tx: Transaction, g: RecordGame, i: Inventory) {
  if (i.fence || !i.grantedAt || !i.calendarReference) throw mismatch()
  const [row] = await tx`INSERT INTO q_venue_slots
    (game, resource, period, local_zone, price, calendar_reference, granted_at, expires_at, status)
    SELECT ${g.id}, ${resourceId(i)}, tstzrange(${g.slot.startsAt},${i.endsAt},'[)'), ${i.timeZone},
      ${g.slot.total}, ${i.calendarReference}, ${i.grantedAt}, ${i.expiresAt}, 'leased'
    WHERE clock_timestamp() < ${g.slot.deadline}::timestamptz ON CONFLICT DO NOTHING RETURNING fence`
  if (!row) throw new Problem('Check the deadline, overlapping bookings and calendar reference before reserving this slot.')
  i.fence = String(row.fence)
}

function terminal(g: RecordGame, i: Inventory) {
  if (g.engine.state === 'cancelled') i.status = i.status === 'booked' || i.status === 'cancelled' ? 'cancelled' : 'released'
  if (g.engine.state === 'unfilled' || g.engine.state === 'rejected') i.status = 'released'
}

export async function persistInventory(
  tx: Transaction,
  g: RecordGame,
  actor: string,
  event: string,
  before: string,
) {
  const i = g.inventory
  if (!i) return
  const old = JSON.parse(before) as Inventory | null
  if (!old) throw mismatch()
  terminal(g, i)
  if (old.status === 'pending' && i.status === 'leased') {
    if (actor !== 'V' || event !== 'grant') throw mismatch()
    return grantSlot(tx, g, i)
  }

  if (old.status === 'pending' || old.status === 'released' || old.status === 'cancelled') {
    if (old.status !== i.status && !(old.status === 'pending' && i.status === 'released')) throw mismatch()
    return
  }

  const commit = i.status === 'booked' && (old.status === 'leased' || i.amendments !== old.amendments)
  const decided = old.review?.status === 'checking' && i.review?.status !== 'checking'
  const started = !old.review && i.review?.status === 'checking'
  if (JSON.stringify(i.review) !== JSON.stringify(old.review)) {
    if (actor !== 'V' || event !== 'confirm' || old.status !== 'leased' || old.practice || !i.review ||
      !(started || decided) || (decided && (old.review?.request !== i.review.request ||
        old.review.startedAt !== i.review.startedAt || !i.review.observedAt ||
        !(i.review.status === 'declined' && i.status === 'released' || i.review.status === 'booked' && commit))))
      throw mismatch()
    await verifiedCollection(tx, g)
  }
  if (old.review?.status === 'checking' && !decided && (i.status !== 'leased' || g.engine.state !== 'funded'))
    throw mismatch()
  const changed = old.status !== i.status || old.amendments !== i.amendments || started || decided
  if (commit && (event !== 'confirm' || actor !== 'V' || g.reference !== bookingReference(i) ||
    (old.status === 'leased' && !i.practice && !decided))) throw mismatch()
  if (old.status === 'booked' && i.status !== 'booked' &&
    (i.status !== 'cancelled' || actor !== 'V' || event !== 'cancel')) throw mismatch()
  if (!changed && event === 'reserve' && !g.lease) return
  if (!i.fence || !i.calendarReference || !i.grantedAt || i.fence !== old.fence || i.grantedAt !== old.grantedAt ||
    i.calendarReference !== old.calendarReference) throw mismatch()
  const [current] = await tx`SELECT game FROM q_venue_slots
    WHERE game=${g.id} AND fence=${i.fence} AND resource=${resourceId(i)}
    AND period=tstzrange(${g.slot.startsAt},${i.endsAt},'[)') AND price=${g.slot.total}
    AND local_zone=${i.timeZone} AND calendar_reference=${i.calendarReference} AND expires_at=${i.expiresAt}
    AND granted_at=${i.grantedAt} AND status=${old.status} AND amendments=${old.amendments}
    AND review IS NOT DISTINCT FROM ${old.review ? JSON.stringify(old.review) : null}::text::jsonb FOR UPDATE`
  if (!current) throw mismatch()
  if (!changed) return

  const roster = g.engine.players.filter(player => player.basis > 0n).length
  const [updated] = await tx`UPDATE q_venue_slots SET status=${i.status}, amendments=${i.amendments},
    review=${i.review ? JSON.stringify(i.review) : null}::text::jsonb, roster=${roster}, changed=clock_timestamp() WHERE game=${g.id} AND fence=${i.fence}
    AND (NOT ${started || (commit && !decided)} OR clock_timestamp() < CASE WHEN status='leased' THEN expires_at ELSE lower(period) END)
    RETURNING game`.catch(error => {
      if (error.code === '23505') throw new Problem('This booking reference is already in use. Check the original calendar entry.')
      throw error
    })
  if (!updated) throw mismatch()
}
