import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import UserSwitchIcon from '@hugeicons/core-free-icons/UserSwitchIcon'
import { useRef, useState } from 'react'
import type { ReplacementCommand } from '../../lib/replacement'
import type { LiveGame } from '../../lib/testnet'
import { Icon } from '../icon'
import type { Submit } from './client'
import { localTime } from './venue'
import { type ApprovalWallet, useElapsed } from './wallet'
import './replacement.css'

type Props = {
  game: LiveGame
  busy: boolean
  blocked: boolean
  stale?: boolean
  wallet?: ApprovalWallet
  submit: Submit
}

export function Replacement({ game, busy, blocked, stale, wallet, submit }: Props) {
  const seat = game.replacement
  const [review, setReview] = useState<{ version: number; weeklyVersion?: number } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const expired = useElapsed(seat?.until ?? seat?.deadline)
  if (!seat) return null
  const { phase, role, price } = seat
  if (role === 'holder' && phase === 'available' && game.admission?.role === 'player' && game.admission.checkedAt) return null
  const locked = busy || stale
  const disabled = locked || blocked || expired
  const send = (action: ReplacementCommand['action']) => submit({
    action, id: game.id, version: game.version, ...(action === 'acceptReplacement' && { limit: price, weeklyVersion: review?.weeklyVersion }),
  })
  const deadline = (iso: string) => <time dateTime={iso}>{localTime(game, iso)}</time>
  const amount = <b>{price} test CKB</b>
  const title = (text: string) => <h3 ref={heading} tabIndex={-1}><Icon icon={UserSwitchIcon} />{text}</h3>

  if (role === 'holder' && phase === 'available') return (
    <details className="seat-transfer">
      <summary>Give up my spot <Icon icon={ArrowDown01Icon} /></summary>
      <p>If nobody replaces you by {deadline(seat.deadline)}, you keep your place and still pay your share.</p>
      <p>Once a replacement pays and the venue confirms, you can claim {amount} plus any earlier refunds still due.</p>
      <button type="button" className="plain" disabled={disabled || !seat.canRequest}
        onClick={() => send('requestReplacement')}>Find a replacement</button>
    </details>
  )

  if (role === 'candidate') return (
    <details className="seat-transfer" open={!game.canJoin}>
      <summary>Join the replacement list <Icon icon={ArrowDown01Icon} /></summary>
      <p>If a place opens up, you’ll have up to five minutes to decide. The current share is {amount}. Joining the list costs nothing.</p>
      <button type="button" className="plain" disabled={disabled || !seat.canWait}
        onClick={() => send('waitForSeat')}>Join the list</button>
    </details>
  )

  if (role === 'substitute' && phase === 'offered') {
    const changed = review !== null && (game.version !== review.version || game.weeklyVersion !== review.weeklyVersion)
    return (
      <section className="seat-transfer">
        {title(expired ? 'Offer expired' : changed ? 'Offer changed' : review === null ? 'A place is available' : 'Review the replacement')}
        {expired ? <p>Refresh to check your place on the list.</p> : changed ?
          <p>Check the updated offer before continuing.</p> : (
          <>
            <p>Take this place for {amount}. The venue must confirm the switch. If it falls through after you pay, you can claim the full amount back.</p>
            {seat.until && <p className="fine">Respond by {deadline(seat.until)}.</p>}
            {review !== null && (
              <p className="fine">{wallet ? 'Approve this payment separately in your wallet.' : 'Your prepared wallet will pay the venue now.'} Routing fee · 0.00 test CKB</p>
            )}
          </>
        )}
        {!expired && <div className="actions">
          {review === null ? (
            <>
              <button ref={trigger} type="button" className="pill" disabled={disabled || !seat.canAccept} onClick={() => {
                setReview({ version: game.version, weeklyVersion: game.weeklyVersion })
                requestAnimationFrame(() => heading.current?.focus())
              }}>Review replacement</button>
              <button type="button" className="plain" disabled={locked || !seat.canDecline}
                onClick={() => send('declineReplacement')}>Decline place</button>
            </>
          ) : (
            <>
              {!changed && <button type="button" className="pill" disabled={disabled || !seat.canAccept}
                onClick={async () => {
                  if (await send('acceptReplacement')) setReview(null)
                }}>{wallet ? 'Request' : 'Pay'} {price} test CKB</button>}
              <button type="button" className="plain" disabled={busy} onClick={() => {
                setReview(null)
                requestAnimationFrame(() => trigger.current?.focus())
              }}>Back</button>
            </>
          )}
        </div>}
      </section>
    )
  }

  return (
    <section className="seat-transfer">
      {role === 'former' ? (
        <>
          {title('Your place was transferred')}
          <p>The venue confirmed your replacement. Your receipt includes {amount} for the place and keeps any earlier refunds separate.</p>
        </>
      ) : role === 'queue' ? (
        <>
          {title('On the replacement list')}
          <p>You’re number {seat.position} in line. Return here to check for an offer before {deadline(seat.deadline)}. You haven’t authorised a payment.</p>
          {seat.canWithdraw && <button type="button" className="plain" disabled={locked}
            onClick={() => send('leaveWaitlist')}>Leave the list</button>}
        </>
      ) : role === 'holder' ? (
        <>
          {title('Your place is still booked')}
          <p>{seat.canKeep ? 'You can stop the search before a replacement accepts.' : 'The switch is being checked.'} You can claim {amount} once the venue confirms.</p>
          {seat.canKeep && <button type="button" className="plain" disabled={locked}
            onClick={() => send('keepPlace')}>Keep my place</button>}
        </>
      ) : role === 'venue' ? (
        <>
          {title('Replacement requested')}
          <p>{phase === 'funded' ? 'The replacement paid. Once you confirm, the original player can claim ' :
            'The original player keeps the place until a replacement pays and you confirm. The place is worth '}{amount}.</p>
        </>
      ) : (
        <>
          {title('Replacement pending')}
          <p>The original player keeps the place until the venue confirms your {amount} payment and accepts the switch.</p>
        </>
      )}
    </section>
  )
}
