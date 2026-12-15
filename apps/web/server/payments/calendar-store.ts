import { display } from '@quorate/domain'
import type postgres from 'postgres'
import type { CalendarDecision } from '../../lib/testnet.ts'
import { Problem } from './booking.ts'
import { bookingReference, validateDecision } from './calendar.ts'
import type { Inventory } from './inventory.ts'
import { latest, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'

type Tx = postgres.TransactionSql
export const resourceId = (i: Inventory) => [i.practice ? 'practice' : 'venue', i.resource.toLowerCase()].join('/')
const stale = () => new Problem('The calendar result changed. Refresh and check the original entry.')

export async function verifiedCollection(tx: Tx, g: RecordGame, original = g) {
  const records = await tx`SELECT leg,hash,payer,principal,observed FROM q_payments WHERE game=${g.id} AND recipient='V'`
  const paid = original.engine.legs.filter(leg => leg.kind === 'hold' && leg.status === 'paid')
  // The audit replays the original review. Later admissions have separate payments.
  if (records.length !== g.engine.legs.filter(l => l.kind === 'hold' && l.status === 'paid').length ||
    new Set(paid.map(l => l.id)).size !== paid.length || display(paid.reduce((n, leg) => n + leg.amount, 0n)) !== g.slot.total)
    throw new Problem('Wait for the full price to reconcile before checking the calendar.')
  for (const leg of paid) {
    const a = latest(g, leg)
    const receipt = records.find(r => r.leg === leg.id)
    if (!receipt || !leg.verified || !a?.verified || !a.sent || a.stage !== 'done' || a.evidence?.status !== 'paid' ||
      (a.approval && a.approval.status !== 'approved') || receipt.observed.getTime() !== a.verified ||
      a.evidence.sender !== 'Success' || a.evidence.receiver !== 'Paid' || a.evidence.fee !== 0n ||
      a.hash !== receipt.hash || leg.player !== receipt.payer || BigInt(receipt.principal) !== leg.amount)
      throw new Problem('A receipt does not match both wallets. Check the payments before continuing.')
  }
  return paid
}

export async function verifyCalendar(db: DB | Tx, g: RecordGame) {
  const i = g.inventory
  if (!i?.review) return
  if ((i.review.status === 'checking' && (g.engine.state !== 'funded' || i.status !== 'leased' || g.reference)) ||
    (i.review.status === 'booked' && (!g.reference || bookingReference(i) !== g.reference)) ||
    (i.review.status === 'declined' && (i.status !== 'released' || g.reference))) throw stale()
  await verifyHold(db, g)
}

export async function verifyHold(db: DB | Tx, g: RecordGame) {
  const i = g.inventory
  if (!i?.fence || !i.calendarReference || !i.grantedAt) throw stale()
  const [verified] = await db`SELECT game FROM q_venue_slots
    WHERE game=${g.id} AND fence=${i.fence} AND resource=${resourceId(i)}
    AND period=tstzrange(${g.slot.startsAt},${i.endsAt},'[)') AND price=${g.slot.total}
    AND local_zone=${i.timeZone} AND calendar_reference=${i.calendarReference} AND expires_at=${i.expiresAt}
    AND granted_at=${i.grantedAt} AND status=${i.status} AND amendments=${i.amendments}
    AND review IS NOT DISTINCT FROM ${i.review ? JSON.stringify(i.review) : null}::text::jsonb`
  if (!verified) throw stale()
}

export async function replayedCalendar(
  db: DB, pool: string, id: string, actor: string, result: CalendarDecision,
) {
  if (actor !== 'V') throw new Problem('Only the venue can confirm the calendar result.')
  validateDecision(result)
  const [prior] = await db`SELECT s.calendar_reference AS hold,s.review FROM q_venue_slots s
    JOIN q_games g ON g.id=s.game WHERE g.pool=${pool} AND s.game=${id}
    AND s.review->>'request'=${result.request} AND s.review->>'status' IN ('booked','declined')`
  if (!prior) return false
  if (prior.hold !== result.hold || (prior.review.booking ?? null) !== result.booking) throw stale()
  return true
}
