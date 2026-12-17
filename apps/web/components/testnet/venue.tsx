import Invoice01Icon from '@hugeicons/core-free-icons/Invoice01Icon'
import CalendarLock01Icon from '@hugeicons/core-free-icons/CalendarLock01Icon'
import FootballPitchIcon from '@hugeicons/core-free-icons/FootballPitchIcon'
import { type FormEvent, useState } from 'react'
import { formatDeadline, formatKickoff } from '../../lib/fixture-time'
import type { LiveGame, Slot } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import type { Submit } from './client'

function schedule(timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  })
}

export function kickOff({ startsAt, inventory }: Slot) {
  if (!inventory) return formatKickoff(startsAt)
  return schedule(inventory.timeZone).formatRange(new Date(startsAt), new Date(inventory.endsAt))
}

export function localTime({ inventory }: Slot, at: string) {
  return inventory ? schedule(inventory.timeZone).format(new Date(at)) : formatDeadline(at)
}

export function SlotDetails({ slot }: { slot: Slot }) {
  const info = slot.inventory
  if (!info) return null
  return (
    <>
      <div className="booking-summary">
        <span><Icon icon={FootballPitchIcon} />Field</span>
        <b>{info.resource}</b>
      </div>
      {slot.reduction && <div className="booking-summary">
        <span><Icon icon={Invoice01Icon} />Reduced from</span>
        <b>{slot.reduction.prior} test CKB</b>
      </div>}
    </>
  )
}

export function calendarLabel(slot: Slot) {
  if (!slot.inventory) return 'Internal test'
  return slot.inventory.practice ? 'Practice calendar' : 'Venue calendar'
}

export function calendarStatus(game: LiveGame, venue: boolean) {
  const info = game.inventory
  if (!info) return null
  if (info.review?.status === 'checking') return venue
    ? 'Payments are verified. Keep this field blocked until you know the result. Never create a second booking.'
    : 'Payments are verified. The venue is checking its calendar. Passes and refunds will wait for the result.'
  if (info.status === 'pending') {
    if (!venue) return 'Joining opens once the operator has blocked the slot on the calendar.'
    if (!info.canGrant) return 'This slot is unavailable. Check the calendar and the joining deadline.'
    return info.practice
      ? 'Use a practice entry for this test. No real pitch will be reserved.'
      : 'Block the field on every booking calendar first. Quorate cannot update those calendars for you.'
  }
  if (info.status === 'leased' && game.state === 'open' && game.exactEight && venue)
    return 'Players can now hold their fixed shares. Confirm the booking once all eight payments arrive.'
  if (info.status === 'leased' && game.state === 'open' && venue)
    return 'Players can now reserve their limits. Once the team pays, return here to confirm the booking.'
  if (game.state === 'booked') return info.practice
    ? 'The operator confirmed this practice reservation. No real pitch was booked.'
    : 'The venue operator confirmed the reservation on their calendar.'
  if (venue && (info.status === 'released' || info.status === 'cancelled'))
    return info.practice ? 'The practice slot is no longer reserved.' : 'This slot has closed. Remove the block from the venue’s calendars.'
  return null
}

export function CalendarBlock({ game }: { game: LiveGame }) {
  const info = game.inventory
  if (!info || info.review?.status === 'checking' || (info.status !== 'pending' && info.status !== 'leased')) return null
  return (
    <div className="booking-summary">
      <span><Icon icon={CalendarLock01Icon} />{info.status === 'pending' ? 'Block until' : 'Held until'}</span>
      <b><time dateTime={info.expiresAt}>{localTime(game, info.expiresAt)}</time></b>
    </div>
  )
}

export function Grant({ game, submit, disabled, judge }: { game: LiveGame; submit: Submit; disabled: boolean; judge?: true }) {
  const [error, setError] = useState('')
  const info = game.inventory
  if (!info?.canGrant) return null
  async function grant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const form = new FormData(event.currentTarget)
    const calendarReference = String(form.get('reference') ?? '').trim()
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 .:/_-]{2,79}$/.test(calendarReference)) {
      setError('Enter 3–80 characters. Start with a letter or number. You can include spaces, dots, colons, slashes, dashes and underscores.')
      event.currentTarget.querySelector('input')?.focus()
      return
    }
    if (!form.has('attested')) return
    await submit({ action: 'grant', id: game.id, version: game.version, calendarReference, attested: true })
  }
  return (
    <form className="fiber-grant" onSubmit={grant}>
      <label htmlFor="calendar-reference">Calendar reference</label>
      <input type="text" name="reference" id="calendar-reference" required maxLength={80}
        defaultValue={judge ? `Practice-${game.id.slice(0, 12)}` : undefined}
        disabled={disabled} autoComplete="off" spellCheck={false} onChange={() => setError('')}
        aria-invalid={!!error} aria-describedby="reference-hint" />
      <p className="fine" id="reference-hint" role={error ? 'alert' : undefined}>
        {error || (judge ? 'This reference identifies your practice game.' : info.practice ? 'Use the reference from your practice entry.' :
          'Enter the hold ID from your calendar. You’ll enter the final booking reference after payment.')}
      </p>
      <label className="fiber-attestation">
        <input name="attested" type="checkbox" required disabled={disabled} />
        <span>{judge ? 'Reserve this slot exclusively on the practice calendar' :
          `I’ve blocked this slot exclusively on ${info.practice ? 'the practice calendar' : 'all venue calendars'}`} until {localTime(game, info.expiresAt)}.</span>
      </label>
      <div className="actions">
        <button type="submit" disabled={disabled} className="pill">Grant exclusive slot <Arrow /></button>
      </div>
    </form>
  )
}
