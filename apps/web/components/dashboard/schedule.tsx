import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon'
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon'
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon'
import Link from 'next/link'
import { useState } from 'react'
import { toLondonInput } from '../../lib/fixture-time'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import { GameList } from './records'
import { useGames } from './workspace'

const day = 86_400_000
const dateKey = (date: Date) => toLondonInput(date).slice(0, 10)
const dateLabel = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'full' })
const month = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const shortMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short' })
const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' })

export function Schedule() {
  const games = useGames()
  const today = dateKey(new Date())
  const [week, setWeek] = useState(0)
  const [selected, setSelected] = useState('')
  const start = new Date(today)
  const monday = start.getTime() + (week * 7 - (start.getUTCDay() + 6) % 7) * day
  const days = Array.from({ length: 7 }, (_, i) => new Date(monday + i * day))
  const period = days[0].getUTCMonth() === days[6].getUTCMonth() ? month.format(days[3])
    : `${shortMonth.format(days[0])} – ${shortMonth.format(days[6])} ${days[6].getUTCFullYear()}`
  const counts = new Map<string, number>()
  const shown = games.filter(game => {
    const date = dateKey(new Date(game.startsAt))
    const timestamp = Date.parse(date)
    if (timestamp < monday || timestamp >= monday + 7 * day) return false
    counts.set(date, (counts.get(date) ?? 0) + 1)
    return !selected || date === selected
  })
  function move(offset: number) {
    setWeek(offset)
    setSelected('')
  }

  return (
    <section className="week" aria-labelledby="schedule-title">
      <div className="week-header">
        <h2 id="schedule-title">Schedule</h2>
        <Link className="text-link" href="/dashboard/games">All games <Arrow /></Link>
      </div>
      <div className="week-view">
        <div className="week-header">
          <h3 aria-live="polite">{period}</h3>
          <button className="today" type="button" onClick={() => { move(0); setSelected(today) }}>Today</button>
          <button className="icon-button" type="button" aria-label="Previous week" onClick={() => move(week - 1)}><Icon icon={ArrowLeft01Icon} /></button>
          <button className="icon-button" type="button" aria-label="Next week" onClick={() => move(week + 1)}><Icon icon={ArrowRight01Icon} /></button>
        </div>
        <div className="week-days">
          {days.map(date => {
            const key = date.toISOString().slice(0, 10)
            const count = counts.get(key) ?? 0
            return (
              <button key={key} type="button" aria-label={`${dateLabel.format(date)}, ${count} ${count === 1 ? 'game' : 'games'}`}
                aria-pressed={selected === key} aria-current={today === key ? 'date' : undefined}
                data-event={count > 0} onClick={() => setSelected(selected === key ? '' : key)}>
                {weekday.format(date)}<strong>{date.getUTCDate()}</strong>
              </button>
            )
          })}
        </div>
        {shown.length ? <GameList games={shown} /> : (
          <p className="no-fixtures" role="status">
            <Icon icon={Calendar03Icon} />{selected ? 'No games on this day.' : 'No games scheduled this week.'}
          </p>
        )}
      </div>
    </section>
  )
}
