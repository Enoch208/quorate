import { display, football } from '@quorate/domain'
import { useState } from 'react'
import {
  dateLabel, dates, maximum, validateTerms, type WeeklySource, type WeeklyTerms,
} from '../../lib/weekly'
import { Arrow } from '../brand'

type Props = {
  source: WeeklySource
  initial: WeeklyTerms
  skipped: string[]
  editing: boolean
  inviteOnly?: boolean
  auto: boolean
  busy: boolean
  onSave: (data: WeeklyTerms) => void
  cancel: () => void
}

export function WeeklyEditor({ source, initial, skipped, editing, busy, onSave, cancel, inviteOnly, auto }: Props) {
  const [terms, setTerms] = useState(initial)
  const [review, setReview] = useState(false)
  const error = validateTerms(terms)
  const automatic = terms.mode === 'auto'
  const label = terms.mode === 'ask' ? 'Ask each time' : 'Remind me'
  function change(field: keyof WeeklyTerms, value: string) {
    setTerms(current => ({ ...current, [field]: value }))
  }
  return (
    <form className="weekly-editor" onSubmit={event => {
      event.preventDefault()
      if (!busy && !error) {
        if (review || automatic) onSave(terms)
        else setReview(true)
      }
    }}>
      <h3>{review ? 'Review six weeks' : editing ? 'Edit your schedule' : 'Plan six weeks'}</h3>
      <p>{source.venue} · {source.practice ? 'Practice schedule' : source.resource} · {source.timeZone}</p>
      <p className="fine">
        Captain {source.captain} · Football · One game per week · Venue wallet {source.payee.slice(0, 8)}…{source.payee.slice(-6)}
      </p>
      {!review ? (
        <fieldset disabled={busy} className="weekly-fields">
          <legend>How should Quorate follow up?</legend>
          <label>Weekly prompt
            <select value={terms.mode} disabled={initial.mode === 'auto'} onChange={event => change('mode', event.target.value)}>
              <option value="remind">Remind me</option>
              <option value="ask">Ask each time</option>
              <option disabled={!auto || inviteOnly} value="auto">Auto-join under my limits</option>
            </select>
          </label>
          <label>First game date
            <input type="date" value={terms.first} disabled={editing} required onChange={event => change('first', event.target.value)} />
          </label>
          <label>Earliest kick-off
            <input type="time" value={terms.from} required onChange={event => change('from', event.target.value)} />
          </label>
          <label>Latest kick-off
            <input type="time" value={terms.to} required onChange={event => change('to', event.target.value)} />
          </label>
          <label>Game limit · test CKB
            <select value={terms.limit} onChange={event => change('limit', event.target.value)}>
              {football.map(rate => <option key={rate.size} value={display(rate.share)}>{display(rate.share)} · {rate.size === 10 ? '10' : `${rate.size}–10`} players</option>)}
            </select>
          </label>
          <label>Monthly budget · test CKB
            <input inputMode="decimal" maxLength={7} value={terms.monthly} required onChange={event => change('monthly', event.target.value)} />
          </label>
        </fieldset>
      ) : (
        <p>{label} · {terms.from}–{terms.to} · Up to {terms.limit} per game and {terms.monthly} each month in test CKB.</p>
      )}
      {automatic ? (
        <p className="fine">Your dedicated local agent can hold and pay test CKB without asking each week.
          {initial.mode === 'auto' && ' Revoke this schedule before switching to manual approval.'}</p>
      ) : (
        <p className="fine">{terms.mode === 'ask' ? 'Review your place or skip that week.' :
          'Check for game reminders when you return.'}
          {inviteOnly && ' Use this invitation to manage your plan and each new game’s link to review it.'}
          {' '}Every payment needs your approval.
          {!auto && ' Auto-join requires a dedicated agent and a registered browser key.'}
        </p>
      )}
      {error ? <p role="alert">{error}</p> : (
        <>
          <ul className="weekly-preview" aria-label="Next six dates">
            {dates(terms.first).map(date => <li key={date}>
              {dateLabel(date, source.timeZone)}{skipped.includes(date) && ' · Skipped'}
            </li>)}
          </ul>
          <p><b>At most {maximum(terms, skipped)} test CKB</b> across six weeks before refunds. Routing fee limit · 0.00 test CKB.</p>
        </>
      )}
      <p className="fine">No late entry, substitutes or group merges.
        {' '}Pause or revoke here at any time.{!automatic && ' Existing holds and payments stay separate.'}</p>
      <div className="actions">
        <button className="pill" type="submit" disabled={busy || !!error || (automatic && !auto)}>{review ? 'Save schedule' : 'Review schedule'} <Arrow /></button>
        {review && <button type="button" className="plain" disabled={busy} onClick={() => setReview(false)}>Edit details</button>}
        <button type="button" className="plain" disabled={busy} onClick={cancel}>Cancel</button>
      </div>
    </form>
  )
}
