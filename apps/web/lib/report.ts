import { display } from '@quorate/domain'

export type ReportLine = {
  id: string
  kind: 'Collection' | 'Refund' | 'Reimbursement' | 'Release' | 'Hold'
  status: 'Received' | 'Returned' | 'Due' | 'Checking' | 'Released' | 'On hold'
  amount: string
  fee?: string
  observedAt?: string
  settledOn?: string
  replacement?: string
  payment?: string
}

export type ReportBooking = {
  id: string
  venue: string
  field: string
  calendar: 'Practice' | 'Venue' | 'Internal test'
  reference: string
  state: 'Booked' | 'Cancelled' | 'Unfilled' | 'Rejected'
  startsAt: string
  serviceDay: string
  zone: string
  mixed: boolean
  reduction?: { prior: string; total: string; effectiveAt: string; revision: string }
  lines: ReportLine[]
}

export type VenueReport = { asOf: string; bookings: ReportBooking[]; incomplete: boolean }
export type ReportFilter = { basis: 'service' | 'settlement'; from: string; to: string }

export function selectBookings(report: VenueReport, filter: ReportFilter) {
  const { basis, from, to } = filter
  const includes = (date?: string) => date && (!from || date >= from) && (!to || date <= to)
  if (report.incomplete || (from && to && from > to)) return []
  if (basis === 'service') return report.bookings.filter(booking => includes(booking.serviceDay))
  return report.bookings.map(booking => ({
    ...booking, lines: booking.lines.filter(line => includes(line.settledOn)),
  })).filter(booking => booking.lines.length)
}

export function totals(bookings: ReportBooking[]) {
  let collected = 0n
  let returned = 0n
  let due = 0n
  let released = 0n
  let pending = 0n
  let fees = 0n
  for (const booking of bookings) {
    for (const line of booking.lines) {
      const amount = BigInt(line.amount)
      if (line.status === 'Received') collected += amount
      else if (line.status === 'Returned') {
        returned += amount
        fees += BigInt(line.fee ?? '0')
      } else if (line.status === 'Released') released += amount
      else if (line.kind === 'Hold') pending += amount
      else due += amount
    }
  }
  const net = collected - returned - fees
  return { collected, returned, fees, net, released, due, pending }
}

export const signed = (value: bigint) => value < 0n ? `−${display(-value)}` : display(value)

function cell(value = '') {
  const normal = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()
  const prefix = /^[=+@\-＝＋＠－]/u.test(normal) ? "'" : ''
  return `"${prefix}${normal.replaceAll('"', '""')}"`
}

const columns = [
  'asset', 'unit', 'booking_id', 'venue', 'field', 'calendar', 'calendar_reference', 'booking_status',
  'service_date', 'kickoff_utc', 'time_zone', 'mixed_game', 'line_id', 'kind', 'payout_status',
  'principal', 'network_fee', 'fee_payer', 'service_fee', 'settlement_date', 'settlement_observed_utc',
  'replacement_chain', 'payment_reference', 'report_as_of_utc',
  'original_test_ckb', 'reduced_test_ckb', 'price_effective_utc', 'offer_revision',
]

export function reportCsv(report: VenueReport, filter: ReportFilter) {
  const rows = [columns.map(cell).join(',')]
  for (const booking of selectBookings(report, filter)) {
    const base = [
      'test CKB', 'shannon', booking.id, booking.venue, booking.field, booking.calendar, booking.reference, booking.state,
      booking.serviceDay, booking.startsAt, booking.zone, booking.mixed ? 'Yes' : 'No',
    ]
    const lines: (ReportLine | undefined)[] = booking.lines.length ? booking.lines : [undefined]
    for (const line of lines) {
      const payer = line?.fee === undefined ? '' : line.status === 'Received' ? 'Player' : 'Venue'
      const cells = [...base, line?.id, line?.kind, line?.status ?? 'No transfer', line?.amount ?? '0',
        line?.fee, payer, '0', line?.settledOn, line?.observedAt, line?.replacement, line?.payment, report.asOf,
        booking.reduction?.prior, booking.reduction?.total, booking.reduction?.effectiveAt, booking.reduction?.revision]
      rows.push(cells.map(value => cell(value)).join(','))
    }
  }
  return rows.length > 1 ? `${rows.join('\r\n')}\r\n` : ''
}
