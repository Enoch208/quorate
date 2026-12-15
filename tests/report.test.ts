import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  reportCsv, type ReportFilter, selectBookings, signed, totals, type VenueReport,
} from '../apps/web/lib/report.ts'

const all: ReportFilter = { basis: 'service', from: '', to: '' }
const report: VenueReport = {
  asOf: '2099-03-08T18:00:00Z', incomplete: false,
  bookings: [{
    id: 'a'.repeat(48), venue: '\t =2+2, "Pitch"\r\n', field: '\u200b@SUM(A1)', calendar: 'Practice', reference: '-2',
    state: 'Booked', startsAt: '2099-03-07T23:30:00Z', serviceDay: '2099-03-08', zone: 'Africa/Lagos', mixed: false,
    lines: [
      { id: 'leg-1', kind: 'Collection', status: 'Received', amount: '720000000', fee: '5',
        observedAt: '2099-03-05T23:30:00Z', settledOn: '2099-03-06' },
      { id: 'leg-2', kind: 'Refund', status: 'Returned', amount: '80000000', fee: '3',
        observedAt: '2099-03-07T11:00:00Z', settledOn: '2099-03-07' },
      { id: 'leg-3', kind: 'Refund', status: 'Checking', amount: '100000000' },
      { id: 'released', kind: 'Release', status: 'Released', amount: '80000000' },
    ],
  }],
}

test('service and settlement use inclusive local dates and only the venue fee reduces proceeds', () => {
  const service = { ...all, from: '2099-03-08', to: '2099-03-08' }
  const included = selectBookings(report, service)
  assert.equal(included.length, 1)
  assert.deepEqual(totals(included), {
    collected: 720000000n, returned: 80000000n, fees: 3n, net: 639999997n, due: 100000000n,
    released: 80000000n, pending: 0n,
  })
  assert.equal(selectBookings(report, { ...service, basis: 'settlement' }).length, 0)
  const settlement = selectBookings(report, { basis: 'settlement', from: '2099-03-07', to: '2099-03-07' })
  assert.equal(signed(totals(settlement).net), '−0.80000003')
  assert.equal(totals(settlement).due, 0n)
  assert.equal(reportCsv(report, { ...service, to: '2099-02-15' }), '')
})

test('formula prefixes, control characters, quotes and commas are neutralised while shannons stay exact', () => {
  const csv = reportCsv(report, all)
  assert.equal(csv.trimEnd().split('\r\n').length, 5)
  assert.match(csv, /"'=2\+2, ""Pitch"""/)
  assert.match(csv, /"'@SUM\(A1\)"/)
  assert.match(csv, /"'-2"/)
  assert.match(csv, /"test CKB","shannon"/)
  assert.match(csv, /"720000000","5","Player","0"/)
  assert.match(csv, /"80000000","3","Venue","0"/)
  assert.doesNotMatch(csv, /\t|\u200b/)
})
