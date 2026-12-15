import { bookingReference } from './calendar.ts'
import { createHmac, timingSafeEqual } from 'node:crypto'
import type postgres from 'postgres'
import type { Profile } from './config.ts'
import { bundle, seats } from './engine-model.ts'
import { latest, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'

export type Seat = { player: string; seat: string; revision: number; paidAt: number }
const minute = 60_000

function sign(p: Profile, ...terms: unknown[]) {
  return createHmac('sha256', p.key).update(JSON.stringify(['attendance-v1', p.pool, ...terms])).digest('hex')
}

export function closes(g: RecordGame) {
  return g.inventory ? Date.parse(g.inventory.endsAt) : Date.parse(g.slot.startsAt) + 60 * minute
}

export async function confirmedSeats(db: DB | postgres.TransactionSql, p: Profile, g: RecordGame): Promise<Seat[]> {
  if (g.pool !== p.pool || !g.reference || !Number.isFinite(closes(g))) return []
  const { state, batch } = g.engine
  if (state !== 'booked' && state !== 'admitting' && state !== 'admission-funded' &&
    !(state === 'recovering' && batch?.late)) return []
  const roster = seats(g.engine)
  const calendar = g.inventory
  if (calendar) {
    if (calendar.status !== 'booked' || bookingReference(calendar) !== g.reference || !calendar.fence) return []
    const [proof] = await db`SELECT game FROM q_venue_slots WHERE game=${g.id} AND status='booked'
      AND COALESCE(review->>'booking',calendar_reference)=${g.reference}
      AND review IS NOT DISTINCT FROM ${calendar.review ? JSON.stringify(calendar.review) : null}::text::jsonb AND fence=${calendar.fence} AND amendments=${calendar.amendments}
      AND roster=${roster.length} AND period=tstzrange(${g.slot.startsAt},${calendar.endsAt},'[)')`
    if (!proof) return []
  }
  const records = await db`SELECT leg,payer,hash,principal FROM q_payments WHERE game=${g.id} AND recipient='V'`
  const payments = new Map(records.map(row => [row.leg, row]))
  const result: Seat[] = []
  for (const holder of roster) {
    const revision = holder.seatVersion ?? 1
    if (!Number.isSafeInteger(revision) || revision < 1) continue
    const legs = bundle(g.engine, holder).filter(l => l.kind === 'hold' && l.allocated && l.status === 'paid')
    const hashes: string[] = []
    let paidAt = 0
    let amount = 0n
    for (const leg of legs) {
      const receipt = payments.get(leg.id)
      const attempt = latest(g, leg)
      if (!attempt?.verified || attempt.evidence?.status !== 'paid' || leg.player !== holder.id ||
        !receipt || receipt.payer !== holder.id || receipt.hash !== attempt.hash || BigInt(receipt.principal) !== leg.amount) continue
      hashes.push(receipt.hash)
      amount += leg.amount
      paidAt = Math.max(paidAt, attempt.verified)
    }
    if (amount < holder.basis || hashes.length !== legs.length) continue
    const seat = sign(p, 'seat', g.id, g.reference, calendar?.fence, holder.id, revision, hashes).slice(0, 32)
    result.push({ player: holder.id, seat, revision, paidAt })
  }
  return result
}

function challenge(p: Profile, seat: string, period: number) {
  return sign(p, 'challenge', seat, period).slice(0, 16).toUpperCase()
}

export function currentPass(p: Profile, g: RecordGame, holder: Seat, now: number) {
  const period = Math.floor(now / minute)
  return {
    code: challenge(p, holder.seat, period),
    expiresAt: new Date(Math.min(closes(g), (period + 2) * minute)).toISOString(),
  }
}

export function verifyPass(p: Profile, roster: Seat[], code: unknown, now: number) {
  if (typeof code !== 'string' || !/^[0-9A-F]{16}$/.test(code)) return
  const period = Math.floor(now / minute)
  const received = Buffer.from(code)
  const matching = roster.filter(({ seat }) =>
    [period, period - 1].some(t => timingSafeEqual(received, Buffer.from(challenge(p, seat, t)))),
  )
  return matching.length === 1 ? matching[0] : undefined
}
