import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon'
import { useRef, useState } from 'react'
import type { CombineOperation, CombineView } from '../../lib/combine'
import type { LiveGame } from '../../lib/testnet'
import { Icon } from '../icon'
import type { Submit } from './client'
import { kickOff, localTime } from './venue'
import './combine.css'

type Props = { game: LiveGame; busy: boolean; blocked: boolean; stale: boolean; submit: Submit }
type Review = { operation: CombineOperation; version: number }

const labels = {
  start: 'Start a group of six', lead: 'Lead the group of four', six: 'Join the six', four: 'Join the four',
  withdraw: 'Leave this group', approve: 'Approve mixed game', decline: 'Decline mixed game',
}

function progress(view: CombineView) {
  if (view.phase === 'declined') return view.funding ? 'Check your receipt for any holds still being released.'
    : 'The proposal was declined. Players can use the original invitation.'
  if (view.phase === 'forming' && !view.four) return 'A second captain needs to start the group of four on this invitation.'
  if (view.phase === 'forming') return 'Each player picks one group. Both captains vote once all ten places are filled.'
  if (view.phase === 'voting') return view.approvals ? 'One captain has approved this roster. Waiting for the second vote.'
    : 'Both captains need to approve this roster.'
  if (view.phase === 'approved') return 'Both captains agreed. Each player must now approve their own share once the venue blocks the slot.'
  return 'Invite two groups to play one five-a-side game. Each player chooses whether to take part.'
}

function consent(view: CombineView, action: CombineOperation) {
  if (action === 'decline') return view.funding
    ? 'End the game for everyone and request release of all player holds. Check your receipt for confirmation.'
    : 'End this proposal for both groups. The original invitation stays open.'
  if (action === 'withdraw') return 'Give up your group place. Both captains will need to approve the new roster.'
  if (action === 'approve') return 'Approve these two groups for one mixed game. Each player will authorise their own hold separately.'
  return 'Agree to play on either team. Your group may split across teams. No funds will be held or collected at this step.'
}

export function CombinePanel({ game, busy, blocked, stale, submit }: Props) {
  const [review, setReview] = useState<Review | null>(null)
  const previous = useRef<HTMLElement | null>(null)
  const heading = useRef<HTMLHeadingElement | null>(null)
  const view = game.combine
  if (!view) return null
  if (view.recovered) return (
    <p className="fine mixed-outcome"><Icon icon={UserGroupIcon} />Six plus four · One confirmed {game.inventory?.practice ? 'practice ' : ''}booking</p>
  )
  if (view.phase === 'closed' || (view.phase === 'declined' && game.state !== 'open')) return null
  const changed = !!review && (review.version !== game.version || !view.operations.includes(review.operation))
  const disabled = (action: CombineOperation) => busy || stale || (blocked && action !== 'withdraw' && action !== 'decline')
  const starting = view.phase === 'available' || view.phase === 'declined'
  function back() {
    setReview(null)
    requestAnimationFrame(() => previous.current?.focus())
  }
  return (
    <details className="mixed-game" open={!starting && view.phase !== 'approved'}>
      <summary><Icon icon={UserGroupIcon} />{starting ? 'Combine two groups' : 'Mixed five-a-side'}<Icon icon={ArrowDown01Icon} /></summary>
      {!starting && <dl className="mixed-counts">
        <div><dt>Group of six{view.side === 'six' && (view.captain ? ' · You lead' : ' · Your group')}</dt><dd>{view.six} of 6</dd></div>
        <div><dt>Group of four{view.side === 'four' && (view.captain ? ' · You lead' : ' · Your group')}</dt><dd>{view.four} of 4</dd></div>
      </dl>}
      <p>{progress(view)}</p>
      <p className="fine">Ten players · {view.price} test CKB each · Players can be on either team.</p>
      {review && (
        <div className="fiber-review">
          <h3 ref={heading} tabIndex={-1}>{changed ? 'The group changed' : labels[review.operation]}</h3>
          {changed ? <p role="alert">Go back and review the current groups.</p> : (
            <>
              <p>{game.venue} · {game.inventory?.resource} · {kickOff(game)}</p>
              <p className="fine">Respond by {localTime(game, game.deadline)}.</p>
              <p>{consent(view, review.operation)}</p>
            </>
          )}
          <div className="actions">
            {!changed && <button type="button" className="pill" disabled={disabled(review.operation)} onClick={async () => {
              if (await submit({ action: 'combine', game: game.id, ...review })) setReview(null)
            }}>{busy ? 'Saving…' : 'Confirm choice'}</button>}
            <button type="button" className="plain" disabled={busy} onClick={back}>Go back</button>
          </div>
        </div>
      )}
      <div hidden={!!review}>
        {view.operations.length > 0 && <div className="actions">
          {view.operations.map(action => (
            <button type="button" key={action} disabled={disabled(action)} className={action === 'approve' ? 'pill' : 'plain'}
              onClick={event => {
                previous.current = event.currentTarget
                setReview({ operation: action, version: game.version })
                requestAnimationFrame(() => heading.current?.focus())
              }}>{labels[action]}</button>
          ))}
        </div>}
      </div>
    </details>
  )
}
