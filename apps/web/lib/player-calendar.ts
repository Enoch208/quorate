function utc(date: Date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function fold(line: string) {
  const encoder = new TextEncoder()
  let length = 0
  let result = ''
  for (const character of line) {
    const size = encoder.encode(character).length
    if (length + size > 75) {
      result += '\r\n '
      length = 1
    }
    result += character
    length += size
  }
  return result
}

export function fixtureCalendar(venue: string, startsAt: string, created = new Date()) {
  const place = venue.toWellFormed().replace(/\r\n?|\n/g, ' ')
  const location = place.replace(/[\\;,]/g, '\\$&')
  const start = new Date(startsAt)
  const end = new Date(start.getTime() + 3_600_000)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Quorate//Booking Demo//EN',
    'BEGIN:VEVENT',
    `UID:${utc(start)}-${encodeURIComponent(place)}@quorate.invalid`,
    `DTSTAMP:${utc(created)}`,
    `DTSTART:${utc(start)}`,
    `DTEND:${utc(end)}`,
    `SUMMARY:Quorate demo — ${location}`,
    `LOCATION:${location}`,
    'DESCRIPTION:Demo only. No real pitch has been booked.',
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.map(fold).join('\r\n'))}`
}
