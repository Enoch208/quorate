import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fixtureCalendar } from '../apps/web/lib/player-calendar.ts'

function readCalendar(venue: string) {
  const file = fixtureCalendar(venue, '2027-10-31T01:30:00+01:00', new Date('2027-07-03T23:54:00.012Z'))
  assert.ok(file.startsWith('data:text/calendar;charset=utf-8,'))
  const text = decodeURIComponent(file.slice(file.indexOf(',') + 1))
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
  return text.replaceAll('\r\n ', '').split('\r\n')
}

test('calendar is a clearly labelled demo lasting one hour across a clock change', () => {
  const lines = readCalendar('Riverside')
  assert.ok(lines.includes('DTSTAMP:20270703T235400Z'))
  assert.ok(lines.includes('DTSTART:20271031T003000Z'))
  assert.ok(lines.includes('DTEND:20271031T013000Z'))
  assert.ok(lines.includes('SUMMARY:Quorate demo — Riverside'))
  assert.ok(lines.includes('LOCATION:Riverside'))
  assert.ok(lines.includes('TRANSP:TRANSPARENT'))
  assert.equal(lines.filter(line => line.startsWith('UID:')).length, 1)
  assert.equal(lines.at(-1), '')
})

test('calendar preserves long UTF-8 venues and escapes user text without adding event properties', () => {
  const name = '⚽'.repeat(24)
  const lines = readCalendar(`${name}, A; B\\C\r\nBEGIN:VALARM`)
  assert.ok(lines.includes(`LOCATION:${name}\\, A\\; B\\\\C BEGIN:VALARM`))
  assert.ok(!lines.includes('BEGIN:VALARM'))
  assert.ok(!lines.some(line => line.startsWith('URL:') || line.startsWith('ATTENDEE:')))
})
