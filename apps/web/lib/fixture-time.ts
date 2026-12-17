const zone = { timeZone: 'Europe/London' } as const
const input = new Intl.DateTimeFormat('sv-SE', {
  ...zone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
})
const day = new Intl.DateTimeFormat('en-GB', {
  ...zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
})
const time = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit' })
const zonedTime = new Intl.DateTimeFormat('en-GB', {
  ...zone, hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
})

export function toLondonInput(date: Date): string {
  return input.format(date).replace(' ', 'T')
}

export function fromLondonInput(value: string): string {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return ''
  const utc = Date.parse(`${value}:00Z`)
  if (!Number.isFinite(utc)) return ''
  const candidates = [new Date(utc), new Date(utc - 3_600_000)].filter((d) => toLondonInput(d) === value)
  return candidates.length === 1 ? candidates[0].toISOString() : ''
}

function hours(start: Date) {
  const end = new Date(start.getTime() + 3_600_000)
  return `${time.format(start)}–${zonedTime.format(end)}`
}

export function formatKickoff(iso: string): string {
  const start = new Date(iso)
  return `${day.format(start)} · ${hours(start)}`
}

export function formatDeadline(iso: string): string {
  const date = new Date(iso)
  return `${day.format(date)} · ${zonedTime.format(date)}`
}

const shortDay = new Intl.DateTimeFormat('en-GB', {
  ...zone, weekday: 'short', day: 'numeric', month: 'short',
})

export function exampleFixture(now: Date) {
  const today = new Date(toLondonInput(now).slice(0, 10))
  const thursday = new Date(today)
  thursday.setUTCDate(today.getUTCDate() + ((4 - today.getUTCDay() + 7) % 7 || 7))
  const date = thursday.toISOString().slice(0, 10)
  const start = new Date(fromLondonInput(`${date}T19:00`))
  const deadline = new Date(fromLondonInput(`${date}T17:00`))
  today.setUTCDate(today.getUTCDate() + 1)
  return {
    kickoff: formatKickoff(start.toISOString()),
    date: day.format(start),
    hours: hours(start),
    preview: `${shortDay.format(start)} · ${zonedTime.format(start)}`,
    deadline: zonedTime.format(deadline),
    refreshAt: Date.parse(fromLondonInput(`${today.toISOString().slice(0, 10)}T00:00`)),
  }
}
