import CalendarAdd01Icon from '@hugeicons/core-free-icons/CalendarAdd01Icon'
import { display, pitch } from '@quorate/domain'
import { type FormEvent, useState } from 'react'
import type { Slot, TestnetView } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Fixture } from '../fixture'
import { Icon } from '../icon'
import type { Submit } from './client'
import { Reduction } from './reduction'
import { kickOff, localTime, SlotDetails } from './venue'

const minute = 60_000
const day = 24 * 60 * minute
const total = display(pitch)
type Props = { view: TestnetView; submit: Submit; busy: boolean }

function local(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * minute).toISOString().slice(0, 16)
}

function instant(value: string) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && local(date) === value ? date.toISOString() : ''
}

function defaults({ slot, offer }: TestnetView) {
  const now = Date.now()
  const after = (hours: number) => local(new Date(now + hours * 60 * minute))
  const current = offer && slot?.inventory ? slot : null
  return {
    venue: slot?.venue ?? '', resource: slot?.inventory?.resource ?? '',
    deadline: current ? local(new Date(current.deadline)) : after(1),
    startsAt: current ? local(new Date(current.startsAt)) : after(2),
    endsAt: current?.inventory ? local(new Date(current.inventory.endsAt)) : after(3),
  }
}

function OfferForm({ view, busy, submit, cancel }: Props & { cancel: () => void }) {
  const [draft, setDraft] = useState(() => defaults(view))
  const [error, setError] = useState('')
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const venue = draft.venue.trim()
  const resource = draft.resource.trim()
  const deadline = instant(draft.deadline)
  const startsAt = instant(draft.startsAt)
  const endsAt = instant(draft.endsAt)
  const preview: Slot = {
    venue, deadline, startsAt, total,
    inventory: { mode: 'operator', resource, endsAt, timeZone, practice: false },
  }
  function field(name: keyof typeof draft, title: string, type = 'datetime-local') {
    return (
      <label>{title}
        <input required name={name} type={type} value={draft[name]} disabled={busy} maxLength={80}
          onChange={event => {
            setError('')
            setDraft({ ...draft, [name]: event.target.value })
          }} />
      </label>
    )
  }
  async function offer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,’'&()+/-]{1,79}$/u.test(venue))
      return setError('Enter a venue name with 2–80 characters, starting with a letter or number.')
    if (!/^[a-z0-9][a-z0-9 ._:/-]{0,79}$/i.test(resource))
      return setError('Start the field name with a letter or number. Use letters, numbers, spaces, dots, colons, slashes, dashes or underscores.')
    if (!deadline || !startsAt || !endsAt) return setError(`Choose valid dates and times in ${timeZone}.`)
    const remaining = Date.parse(deadline) - Date.now()
    if (remaining <= 0 || remaining > 120 * minute) return setError('Choose a joining deadline in the next two hours.')
    if (Date.parse(startsAt) - Date.parse(deadline) < 2 * minute)
      return setError('Allow at least two minutes between the joining deadline and kick-off.')
    if (Date.parse(startsAt) - Date.now() > 365 * day) return setError('Choose a kick-off within the next year.')
    const duration = Date.parse(endsAt) - Date.parse(startsAt)
    if (duration < minute || duration > day) return setError('Choose an end time between one minute and 24 hours after kick-off.')
    if (await submit({ action: 'offer', venue, resource, timeZone, startsAt, endsAt, deadline })) cancel()
  }
  return (
    <div className="booking-layout" data-draft="true">
      <Fixture mode="Fiber testnet" count={0} state="interested" status="Slot preview" venue={venue || 'Your venue'}
        when={startsAt && endsAt && endsAt > startsAt ? kickOff(preview) : 'Choose the playing time'}
        total={total} deadline={deadline && localTime(preview, deadline)}>
        {resource && <SlotDetails slot={preview} />}
      </Fixture>
      <form className="booking-content fiber-offer" onSubmit={offer}>
        <h2><Icon icon={CalendarAdd01Icon} />{view.offer ? 'Replace the offer' : 'Offer a slot'}</h2>
        <p>After the captain publishes the invitation, block the slot on every venue calendar before players join.</p>
        <div className="fiber-fields">
          {field('venue', 'Venue name', 'text')}
          {field('resource', 'Field', 'text')}
        </div>
        <div className="fiber-fields">
          {field('startsAt', 'Kick-off')}
          {field('endsAt', 'End time')}
          {field('deadline', 'Joining deadline')}
          <p className="fine">All times in {timeZone}. Set the deadline within two hours from now and at least two minutes before kick-off.</p>
        </div>
        <p className="fine">Pitch total · {total} test CKB. No commercial payment is made.</p>
        {error && <p role="alert" className="fiber-warning">{error}</p>}
        <div className="actions">
          <button type="submit" disabled={busy} className="pill">{view.offer ? 'Replace offer' : 'Offer slot'} <Arrow /></button>
          {view.slot && <button type="button" disabled={busy} className="plain" onClick={cancel}>Cancel</button>}
        </div>
      </form>
    </div>
  )
}

export function OperatorOffer(props: Props) {
  const [editing, setEditing] = useState(false)
  const { slot, offer, games } = props.view
  if (editing || !slot) return <OfferForm {...props} cancel={() => setEditing(false)} />
  const game = !offer && games.find(item => item.startsAt === slot.startsAt && item.venue === slot.venue &&
    item.inventory?.resource === slot.inventory?.resource)
  return (
    <div className="booking-layout">
      {offer && <Fixture mode="Fiber testnet" count={0} state="interested" status="Venue calendar" venue={slot.venue}
        when={kickOff(slot)} total={slot.total} deadline={localTime(slot, slot.deadline)}>
        <SlotDetails slot={slot} />
      </Fixture>}
      <section className="booking-content fiber-offer">
        <h2><Icon icon={CalendarAdd01Icon} />{offer ? 'Slot offered' : 'Latest slot'}</h2>
        {!offer && <p><b>{slot.venue} · {slot.inventory?.resource}</b><br />{kickOff(slot)}</p>}
        <p>{offer ? 'The captain can now publish this invitation. Once published, open the game to block the slot on every venue calendar.' :
          'Open the game to manage the calendar block and check the reservation.'}</p>
        <p className="fine">Quorate does not update your calendar. No commercial payment is made.</p>
        {offer && (props.view.canReduce || props.view.reduceAt || slot.reduction) && <Reduction key={offer} slot={slot} offer={offer} scheduled={props.view.reduceAt} busy={props.busy} submit={props.submit} />}
        <div className="actions">
          {game && <a className="pill" href={`/dashboard/testnet/${game.id}`}>Open game <Arrow /></a>}
          <button className="plain" type="button" disabled={props.busy} onClick={() => setEditing(true)}>
            {offer ? 'Replace offer' : 'Offer another slot'}
          </button>
        </div>
      </section>
    </div>
  )
}
