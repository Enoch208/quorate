import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import Download02Icon from '@hugeicons/core-free-icons/Download02Icon'
import Invoice01Icon from '@hugeicons/core-free-icons/Invoice01Icon'
import { useState } from 'react'
import {
  type ReportBooking, reportCsv, type ReportFilter, selectBookings, signed, totals, type VenueReport,
} from '../../lib/report'
import { Icon } from '../icon'
import './report.css'

type Props = { report: VenueReport; current?: string; stale: boolean }
const all: ReportFilter = { basis: 'service', from: '', to: '' }

function download(report: VenueReport, filter: ReportFilter) {
  const csv = reportCsv(report, filter)
  if (!csv) return
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `quorate-testnet-${filter.basis}-${report.asOf.slice(0, 10)}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function Summary({ bookings, service }: { bookings: ReportBooking[]; service: boolean }) {
  const money = totals(bookings)
  return (
    <div className="settlement-summary">
      <section>
        <h3>Verified transfers · test CKB</h3>
        <dl className="ledger">
          <div><dt>Collected</dt><dd>{signed(money.collected)}</dd></div>
          <div><dt>Returned to players</dt><dd>{signed(money.returned)}</dd></div>
          <div><dt>Venue network fees</dt><dd>{signed(money.fees)}</dd></div>
          <div><dt>Net received</dt><dd>{signed(money.net)}</dd></div>
        </dl>
      </section>
      {service && <section>
        <h3>Holds and refunds · test CKB</h3>
        <dl className="ledger">
          <div><dt>Held or checking</dt><dd>{signed(money.pending)}</dd></div>
          <div><dt>Released without charge</dt><dd>{signed(money.released)}</dd></div>
          <div><dt>Still owed to players</dt><dd>{signed(money.due)}</dd></div>
          <div><dt>After outstanding refunds</dt><dd>{signed(money.net - money.due)}</dd></div>
        </dl>
      </section>}
    </div>
  )
}

function RecordRows({ booking, current }: { booking: ReportBooking; current?: string }) {
  const amount = totals([booking])
  return (
    <details className="settlement-booking">
      <summary>
        <span>{booking.venue} · {booking.reference || booking.id.slice(0, 10)}
          {booking.reduction && <small>Reduced from {booking.reduction.prior} to {booking.reduction.total} test CKB for ten players</small>}
          <small>{booking.serviceDay} · {booking.state} · {booking.calendar}{booking.mixed && ' · Mixed game'}</small>
        </span>
        <b>{signed(amount.net)} test CKB</b><Icon icon={ArrowDown01Icon} />
      </summary>
      <p className="fine">Booking {booking.id} · {booking.zone}{booking.field && ` · ${booking.field}`}</p>
      {booking.lines.length ? (
        <ul>
          {booking.lines.map(line => (
            <li key={line.id}>
              <span>{line.kind} · {line.status}<small>{line.id}{line.payment && ` · Payment ${line.payment}…`}</small></span>
              <b>{signed(BigInt(line.amount))} test CKB</b>
              {line.observedAt && <small>Verified {new Date(line.observedAt).toUTCString()}</small>}
              {line.replacement && <small>{line.replacement}</small>}
            </li>
          ))}
        </ul>
      ) : <p>No transfers for this game.</p>}
      {!current && <a href={`/dashboard/testnet/${booking.id}`} className="plain">View booking</a>}
    </details>
  )
}

export function ReportPanel({ report, current, stale }: Props) {
  const [filter, set] = useState<ReportFilter>(all)
  const invalid = Boolean(filter.from && filter.to && filter.from > filter.to)
  const bookings = selectBookings(report, filter)
  const service = filter.basis === 'service'
  const exportable = !stale && bookings.length > 0
  return (
    <details className="settlement">
      <summary><Icon icon={Invoice01Icon} />Venue settlement report<Icon icon={ArrowDown01Icon} /></summary>
      <div className="settlement-body">
        <p className="fine">Fiber testnet ledger · {new Date(report.asOf).toUTCString()}</p>
        {report.incomplete ? <p role="alert">The payments and booking records don’t match. Refresh before exporting.</p> : (
          <>
            <div className="settlement-filters">
              <label>Filter by
                <select value={filter.basis} onChange={event => set({ ...filter, basis: event.target.value === 'service' ? 'service' : 'settlement' })}>
                  <option value="service">Service date</option>
                  <option value="settlement">Settlement date</option>
                </select>
              </label>
              <label>From<input type="date" value={filter.from} onChange={event => set({ ...filter, from: event.target.value })} /></label>
              <label>To<input type="date" value={filter.to} onChange={event => set({ ...filter, to: event.target.value })} /></label>
              <button className="plain" type="button" onClick={() => set(all)}>Reset filters</button>
            </div>
            <p className="fine">{service
              ? 'Includes games by kick-off date in each venue’s time zone. Outstanding refunds reduce the amount the venue keeps.'
              : 'Includes transfers by the date Fiber settlement was verified in the venue’s time zone. Use service date to see holds and outstanding refunds.'}</p>
            {invalid ? <p role="alert">Choose an end date on or after the start date.</p> :
              !bookings.length ? <p role="status">{service ? 'No bookings match these dates.' : 'No verified transfers match these dates.'}</p> : (
                <>
                  <Summary bookings={bookings} service={service} />
                  <div className="settlement-tools">
                    <h3 aria-live="polite">{bookings.length === 1 ? '1 game' : `${bookings.length} games`} · Net received</h3>
                    <button type="button" className="plain" disabled={!exportable} onClick={() => download(report, filter)}>
                      <Icon icon={Download02Icon} />Download CSV
                    </button>
                  </div>
                  <p className="fine">{stale ? 'Refresh to export the latest report.' :
                    'CSV amounts are in shannons. For support, use the booking reference and line ID.'}</p>
                  {bookings.map(booking => <RecordRows key={booking.id} booking={booking} current={current} />)}
                </>
              )}
          </>
        )}
      </div>
    </details>
  )
}
