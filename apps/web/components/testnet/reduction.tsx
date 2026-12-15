import Invoice01Icon from '@hugeicons/core-free-icons/Invoice01Icon'
import { type FormEvent, useRef, useState } from 'react'
import { reducedShare, reducedTotal } from '../../lib/price'
import type { Slot } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import type { Submit } from './client'
import { localTime } from './venue'
import './reduction.css'

type Props = { slot: Slot; offer: string; scheduled?: string; busy: boolean; submit: Submit }

export function Reduction({ slot, offer, scheduled, busy, submit }: Props) {
  const [time, setTime] = useState('')
  const [error, setError] = useState('')
  const trigger = useRef<HTMLDetailsElement>(null)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

  async function reduce(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const at = new Date(time)
    if (time && (!(at.getTime() > Date.now() && at.getTime() < Date.parse(slot.deadline)) ||
      new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) !== time))
      return setError('Choose a time before joining closes, or clear the time to reduce the price now.')
    setError('')
    await submit({ action: 'reduce', offer, floor: reducedTotal, effectiveAt: time ? at.toISOString() : null, attested: true })
  }

  if (slot.reduction) return (
    <p role="status">Price reduced to <b>{slot.total} test CKB</b> for ten players. Each player approves {reducedShare} test CKB.</p>
  )
  if (scheduled) return (
    <p role="status">The price drops to {reducedTotal} test CKB on {localTime(slot, scheduled)} if the slot is still available and unpublished.</p>
  )
  return (
    <details ref={trigger} className="fiber-reduction">
      <summary><Icon icon={Invoice01Icon} />Reduce the price for ten players</summary>
      <form onSubmit={reduce}>
        <p>Lower the total from {slot.total} to <b>{reducedTotal} test CKB</b>. All ten players must approve {reducedShare} test CKB each.</p>
        <p className="fine">Publishing locks the price. A scheduled reduction only applies if the slot is still available and unpublished.</p>
        <label>Start time in {zone} (optional)
          <input type="datetime-local" value={time} disabled={busy} onChange={event => { setTime(event.target.value); setError('') }} />
        </label>
        <label className="fiber-attestation">
          <input type="checkbox" disabled={busy} required />
          I checked the venue calendar. This slot is unsold and I approve the lower price.
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button className="pill" type="submit" disabled={busy}>{time ? 'Schedule reduction' : 'Reduce now'} <Arrow /></button>
          <button type="button" className="plain" disabled={busy} onClick={() => {
            const details = trigger.current
            if (!details) return
            details.querySelector('form')?.reset()
            setTime('')
            setError('')
            details.open = false
            details.querySelector('summary')?.focus()
          }}>Cancel</button>
        </div>
      </form>
    </details>
  )
}
