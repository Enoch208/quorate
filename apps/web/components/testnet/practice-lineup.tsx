import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon'
import { useRef, useState } from 'react'
import type { LiveGame } from '../../lib/testnet'
import type { PracticeLineupView } from '../../lib/practice-lineup'
import { Icon } from '../icon'
import type { Submit } from './client'
import { kickOff, localTime } from './venue'
import { useElapsed } from './wallet'
import './practice-lineup.css'

type Props = { game: LiveGame; busy: boolean; blocked: boolean; stale: boolean; submit: Submit }
type Review = { game: string; version: number; offer: PracticeLineupView }

export function PracticeLineup({ game, busy, blocked, stale, submit }: Props) {
  const [review, setReview] = useState<Review | null>(null)
  const [accepted, setAccepted] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const expired = useElapsed(review?.offer.expiresAt)
  const offer = game.practiceLineup
  const disabled = blocked || stale || busy

  function back() {
    setReview(null)
    setAccepted(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  if (!review) {
    if (!offer) return null
    return (
      <button className="plain lineup-start" ref={trigger} type="button" disabled={disabled} onClick={() => {
        setReview({ game: game.id, version: game.version, offer })
        requestAnimationFrame(() => title.current?.focus())
      }}>
        <Icon icon={UserGroupIcon} size={21} />Review nine practice players
      </button>
    )
  }

  const changed = !offer || review.game !== game.id || review.version !== game.version || expired
  const { groups, maximum, share, approval, expiresAt } = review.offer
  return (
    <form className="practice-lineup fiber-review" onSubmit={async event => {
      event.preventDefault()
      if (disabled || changed || !accepted) return
      if (await submit({ action: 'practiceLineup', game: review.game, version: review.version, approval, accepted: true })) back()
    }}>
      <h3 ref={title} tabIndex={-1}>{changed ? 'Review the game again' : 'Prepare nine practice players'}</h3>
      {changed ? <p role="status">The booking changed or the review expired. Refresh before authorising any holds.</p> : (
        <>
          <p><b>{game.venue} · {game.inventory?.resource}</b><br />{kickOff(game)}</p>
          <p className="fine">Joining closes {localTime(game, game.deadline)}. All amounts are in test CKB.</p>
          <table>
            <thead><tr><th scope="col">Wallets</th><th scope="col">Limit each</th><th scope="col">Group limit</th></tr></thead>
            <tbody>
              {groups.map(({ accounts, limit, total }) => (
                <tr key={accounts[0]}>
                  <th scope="row">{accounts[0]}–{accounts.at(-1)}</th>
                  <td>{limit}</td><td>{total}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row" colSpan={2}>Maximum on hold</th><td>{maximum}</td></tr></tfoot>
          </table>
          <p>Fiber will place holds on these nine team wallets now. P10 must approve separately. If all ten play, each pays {share} test CKB when joining closes. Unused holds are released.</p>
          <p className="fine">Fiber testnet · Routing fee 0.00 test CKB · Review expires {localTime(game, expiresAt)}.</p>
          <label className="fiber-attestation">
            <input required type="checkbox" checked={accepted} disabled={busy} onChange={event => setAccepted(event.target.checked)} />
            I’m authorised to place these holds on all nine practice wallets.
          </label>
        </>
      )}
      <div className="actions">
        {!changed && <button type="submit" className="pill" disabled={!accepted || disabled}>Hold up to {maximum} test CKB</button>}
        <button type="button" className="plain" disabled={busy} onClick={back}>Back</button>
      </div>
    </form>
  )
}
