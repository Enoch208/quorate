import CalendarLock01Icon from '@hugeicons/core-free-icons/CalendarLock01Icon'
import { type FormEvent, useRef, useState } from 'react'
import type { LiveGame } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import type { Submit } from './client'
import { localTime } from './venue'

type Props = { game: LiveGame; submit: Submit; disabled: boolean }

export function CalendarCheck({ game, submit, disabled }: Props) {
  const [decline, setDecline] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const info = game.inventory
  const request = info?.review?.request
  const hold = info?.calendarReference
  if (!info || !request || !hold || info.review?.status !== 'checking') return null
  function change() {
    setError('')
    setDecline(!decline)
    requestAnimationFrame(() => heading.current?.focus())
  }
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!request || !hold || disabled) return
    const form = new FormData(event.currentTarget)
    const booking = decline ? null : String(form.get('booking') ?? '').trim()
    if (booking !== null && !/^[a-z0-9][a-z0-9 ._:/-]{2,79}$/i.test(booking)) {
      setError('Enter a booking reference of 3–80 characters, starting with a letter or number.')
      event.currentTarget.querySelector('input')?.focus()
      return
    }
    if (!form.has('verified')) return
    await submit({ action: 'confirm', id: game.id, version: game.version, calendar: {
      request, hold, booking, attested: true,
    } })
  }
  return (
    <div className="fiber-review">
      <h3 ref={heading} tabIndex={-1}>{decline ? 'Verify there is no booking' : 'Check the original hold'}</h3>
      <p className="fine">Calendar reference · <b>{hold}</b></p>
      <p className="fine">Hold deadline · {localTime(game, info.expiresAt)}</p>
      <p>{decline ? 'This releases the field and records a refund due for every paid share. Each player must claim it.' :
        'Check the venue calendar. If the result is unclear, leave this review open and check the same entry later.'}</p>
      <form key={String(decline)} className="fiber-grant" onSubmit={record}>
        {!decline && <>
          <label htmlFor="booking-reference">Final booking reference</label>
          <input id="booking-reference" type="text" name="booking" required maxLength={80}
            disabled={disabled} autoComplete="off" spellCheck={false} onChange={() => setError('')}
            aria-invalid={!!error} aria-describedby="booking-hint" />
          <p id="booking-hint" className="fine" role={error ? 'alert' : undefined}>
            {error || 'The captain and paid players will see this reference. Leave out names and private details.'}
          </p>
        </>}
        <label className="fiber-attestation">
          <input name="verified" type="checkbox" required disabled={disabled} />
          <span>{decline ? 'I checked every venue calendar. There is no reservation and I released the hold.' :
            'I checked the original entry. The venue confirmed this field and time before the hold deadline.'}</span>
        </label>
        <div className="actions">
          <button className="pill" type="submit" disabled={disabled}>
            {decline ? 'Record refunds due' : 'Record booking'} <Arrow />
          </button>
          <button className="plain" type="button" onClick={change} disabled={disabled}>
            {decline ? 'Go back' : 'No booking found'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function CalendarReceipt({ game }: { game: LiveGame }) {
  const info = game.inventory
  const result = info?.review
  if (!info || !result) return null
  const label = result.status === 'checking' ? 'Waiting for the venue' :
    result.status === 'declined' ? 'No booking found' : game.state === 'cancelled' ? 'Booking cancelled' : 'Booking confirmed'
  return (
    <details>
      <summary>Calendar record <Icon icon={CalendarLock01Icon} /></summary>
      <p className="fine">{label} · {result.status === 'checking' ? 'Manual review' : 'Staff record'}</p>
      {info.calendarReference && <p className="fine">Original hold · <b>{info.calendarReference}</b></p>}
      {game.reference && <p className="fine">Booking · <b>{game.reference}</b></p>}
      <p className="fine">Review started · {localTime(game, result.startedAt)}</p>
      {result.observedAt && <p className="fine">Result recorded · {localTime(game, result.observedAt)}</p>}
    </details>
  )
}
