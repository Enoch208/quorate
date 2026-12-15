import type { ReportBooking, ReportLine, VenueReport } from '../../lib/report.ts'
import { validPrice } from './price.ts'
import type { Profile } from './config.ts'
import type { Leg } from './engine-model.ts'
import { decode, latest, type RecordGame, transfer } from './journal.ts'
import type { DB } from './store.ts'
import { localDay } from './weekly-model.ts'

type Posting = { leg: string; hash: string; payer: string; recipient: string; principal: string; observed: string }

function reference(g: RecordGame, leg: Leg) {
  const index = g.engine.transfers?.findIndex(t => t.payment === leg.id || t.payout === leg.id) ?? -1
  const change = g.engine.transfers?.[index]
  return change ? `Seat ${change.rank + 1} / change ${index + 1} / ${change.payment} / ${change.payout}` : undefined
}

function paid(g: RecordGame, leg: Leg, entry: Posting | undefined, zone: string): ReportLine | undefined {
  const a = latest(g, leg)
  if (!entry || !a?.verified || a.evidence?.status !== 'paid' || a.evidence.fee < 0n) return
  const t = transfer(leg, a)
  if (t.hash !== entry.hash || t.from !== entry.payer || t.to !== entry.recipient ||
    String(t.amount) !== entry.principal || Date.parse(entry.observed) !== a.verified) return
  const incoming = leg.kind === 'hold'
  return {
    id: leg.id, amount: entry.principal, fee: String(a.evidence.fee),
    kind: incoming ? 'Collection' : leg.kind === 'refund' ? 'Refund' : 'Reimbursement',
    status: incoming ? 'Received' : 'Returned',
    observedAt: new Date(a.verified).toISOString(), settledOn: localDay(a.verified, zone),
    payment: entry.hash.slice(0, 14), replacement: reference(g, leg),
  }
}

function reconcile(g: RecordGame, entries: Posting[], zone: string) {
  const lines: ReportLine[] = []
  const postings = new Map(entries.map(entry => [entry.leg, entry]))
  let released = 0n
  let held = 0n
  let checking = 0n
  for (const leg of g.engine.legs) {
    if (leg.status === 'paid') {
      const line = paid(g, leg, postings.get(leg.id), zone)
      if (!line) return
      lines.push(line)
      postings.delete(leg.id)
    } else if (leg.kind !== 'hold') {
      lines.push({
        id: leg.id, amount: String(leg.amount), kind: leg.kind === 'refund' ? 'Refund' : 'Reimbursement',
        status: leg.status === 'new' || leg.status === 'released' ? 'Due' : 'Checking', replacement: reference(g, leg),
      })
    } else if (leg.status === 'released') {
      if (leg.verified) released += leg.amount
    } else if (leg.status === 'held') held += leg.amount
    else checking += leg.amount
  }
  if (postings.size) return
  if (released) lines.push({ id: 'released', kind: 'Release', status: 'Released', amount: String(released) })
  if (held) lines.push({ id: 'held', kind: 'Hold', status: 'On hold', amount: String(held) })
  if (checking) lines.push({ id: 'checking', kind: 'Hold', status: 'Checking', amount: String(checking) })
  return lines
}

function state(g: RecordGame): ReportBooking['state'] | undefined {
  switch (g.engine.state) {
    case 'cancelled': return 'Cancelled'
    case 'rejected': return 'Rejected'
    case 'unfilled': return 'Unfilled'
    default: if (g.reference) return 'Booked'
  }
}

export async function venueReport(db: DB, p: Profile, actor: string, id: string | null): Promise<VenueReport | undefined> {
  if (actor !== 'V') return
  const rows = await db`SELECT g.data, (
    SELECT json_agg(json_build_object('leg',leg,'hash',hash,'principal',principal::text,'payer',payer,
      'recipient',recipient,'observed',observed)) FROM q_payments WHERE game=g.id
    ) entries, statement_timestamp() AS snapshot
    FROM q_games g WHERE g.pool=${p.pool} AND (${id}::text IS NULL OR g.id=${id})
    ORDER BY g.changed DESC`
  const bookings: ReportBooking[] = []
  const asOf = (rows[0]?.snapshot ?? new Date()).toISOString()
  for (const row of rows) {
    const g = decode(row.data)
    const status = state(g)
    if (!status || g.pool !== p.pool || (id && id !== g.id)) continue
    const info = g.inventory
    const zone = info?.timeZone ?? 'Europe/London'
    const lines = reconcile(g, row.entries ?? [], zone)
    if (!lines || !validPrice(p, g)) return { asOf, incomplete: true, bookings: [] }
    bookings.push({
      ...(g.slot.reduction && { reduction: { ...g.slot.reduction, total: g.slot.total } }),
      id: g.id, venue: g.slot.venue, field: info?.resource ?? '', state: status,
      calendar: !info ? 'Internal test' : info.practice ? 'Practice' : 'Venue',
      reference: g.reference ?? info?.calendarReference ?? '', startsAt: g.slot.startsAt,
      serviceDay: localDay(g.slot.startsAt, zone), zone, mixed: Boolean(g.engine.combine?.recoveredAt), lines,
    })
  }
  if (id && !bookings.length) return
  return { asOf, bookings, incomplete: false }
}
