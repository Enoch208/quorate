import LockKeyholeIcon from '@hugeicons/core-free-icons/LockKeyholeIcon'
import { useRef, useState } from 'react'
import { amount } from '../../lib/games'
import type { LiveGame } from '../../lib/testnet'
import { Arrow } from '../brand'
import { Icon } from '../icon'
import type { Submit } from './client'
import { tiers } from './list'
import { type Action, type Instruction, refundAmount, terms } from './terms'
import { Grant } from './venue'
import { type ApprovalWallet, WalletRequest } from './wallet'

type Props = { game: LiveGame; submit: Submit; busy: boolean; blocked: boolean; stale: boolean; wallet?: ApprovalWallet; judge?: true }

function Limit({ game, disabled, choose, wallet }: { game: LiveGame; disabled: boolean; choose: (value: string) => void; wallet?: ApprovalWallet }) {
  const late = game.state === 'booked'
  const mixed = game.combine?.phase === 'approved'
  const rates = tiers(game).filter(rate =>
    (!late || (game.nextPrice && amount(rate.share) <= amount(game.nextPrice))) &&
    (!mixed || rate.share === game.combine?.price) &&
    (!game.weeklyCeiling || amount(rate.share) <= amount(game.weeklyCeiling)))
  const [selected, setSelected] = useState('')
  const limit = rates.find(rate => rate.share === selected)?.share ?? rates[0]?.share
  if (!limit) return null
  if (game.exactEight) return (
    <>
      <div className="statement-heading"><h3>Your fixed share</h3>test CKB</div>
      <dl className="fiber-prices">
        <div><dt>One hold</dt><dd>{limit}</dd></div>
        <div><dt>Players needed</dt><dd>{rates[0].size}</dd></div>
      </dl>
      <p className="fine">All eight holds must be verified when joining closes. If the team falls short, every hold is released.</p>
      <div className="actions">
        <button className="pill" type="button" disabled={disabled} onClick={() => choose(limit)}>Review hold <Arrow /></button>
      </div>
    </>
  )
  const wait = late && limit !== game.nextPrice
  return (
    <>
      <fieldset disabled={disabled}>
        <legend><Icon icon={LockKeyholeIcon} />{late ? 'Join before kick-off' : mixed || game.reduction ? 'Your share' : 'Set your private limit'} · test CKB</legend>
        <div className="options">
          {rates.map(({ size, share }) => (
            <label key={size}>
              <input type="radio" name="limit" checked={share === limit} onChange={() => setSelected(share)} />
              <b>{share}</b>
              <span>{size} players</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="fine">
        {game.weeklyCeiling && `Your weekly limit for this game is ${game.weeklyCeiling} test CKB. `}
        {game.reduction ? 'All ten players must approve this price. If fewer join, the holds are released.'
          : mixed ? 'The mixed game needs ten verified shares. If fewer players join, all holds will be released.'
          : wait ? 'At this price, you’ll wait for one more player. Joining as a pair lowers the cost for everyone.'
          : wallet ? `Review the amount, then approve each payment in your ${wallet.kind} wallet.`
            : late ? 'You’ll pay when you join. The venue confirms the extra places separately.'
            : 'A higher limit lets a smaller team play. You can leave before the captain closes joining or the deadline passes.'}
      </p>
      <div className="actions">
        <button className="pill" type="button" disabled={disabled} onClick={() => choose(limit)}>
          {wait ? 'Review queue' : late ? 'Review payment' : 'Review hold'} <Arrow />
        </button>
      </div>
    </>
  )
}

export function Decisions({ game, busy, blocked, stale, wallet, submit, judge }: Props) {
  const [review, setReview] = useState<Instruction | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  function choose(action: Action, limit?: string) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setReview({ action, limit, id: game.id, version: game.version, ...(action === 'join' && { weeklyVersion: game.weeklyVersion }) })
    requestAnimationFrame(() => heading.current?.focus())
  }
  function disabled(action: Action) {
    return busy || stale || (blocked && action !== 'leave' && action !== 'cancel' && action !== 'reject')
  }
  const actions: [boolean, Action, string][] = [
    [game.canClaim, 'claim', `Claim ${refundAmount(game)}`],
    [game.canConfirm, 'confirm', game.replacement?.phase === 'funded' ? 'Review replacement' :
      game.state === 'admission-funded' ? 'Review extra places' : 'Review reservation'],
    [game.canReject, 'reject', 'Decline'],
    [game.canClose, 'close', 'Close joining'],
    [game.canLeave, 'leave', 'Leave game'],
    [game.canCancel, 'cancel', 'Cancel game'],
  ]
  let confirmation = null
  if (review) {
    const allowed = review.action === 'join' ? game.canJoin : actions.some(([show, action]) => show && action === review.action)
    const changed = game.version !== review.version || !allowed || (review.action === 'join' && review.weeklyVersion !== game.weeklyVersion)
    const { text, button } = terms(game, review, wallet)
    confirmation = (
      <div className="fiber-review">
        <h3 tabIndex={-1} ref={heading}>{changed ? 'The game changed' : 'Review your decision'}</h3>
        <p>{changed ? 'Go back and check the latest amounts before continuing.' : text}</p>
        {!changed && review.action === 'confirm' && game.inventory?.calendarReference && (
          <p className="fine">Calendar reference · <b>{game.inventory.calendarReference}</b></p>
        )}
        {!changed && review.action === 'join' && <p className="fine">Fiber testnet · You approve a routing fee of 0.00 test CKB.</p>}
        <div className="actions">
          {!changed && (
            <button type="button" className="pill" disabled={disabled(review.action)} onClick={async () => {
              await submit(review)
              setReview(null)
            }}>
              {busy ? 'Sending…' : button}
            </button>
          )}
          <button type="button" className="plain" disabled={busy} onClick={() => {
            setReview(null)
            requestAnimationFrame(() => {
              if (trigger.current?.isConnected) trigger.current.focus()
              else document.querySelector<HTMLElement>('.booking h1')?.focus()
            })
          }}>Go back</button>
        </div>
      </div>
    )
  }
  return (
    <>
      {confirmation}
      <div hidden={!!review}>
        {game.inventory?.canGrant && <Grant key={game.version} game={game} judge={judge} submit={submit} disabled={busy || blocked || stale} />}
        {wallet && <WalletRequest wallet={wallet} game={game} blocked={blocked || busy || stale} />}
        {game.canJoin && <Limit game={game} wallet={wallet} disabled={disabled('join')} choose={limit => choose('join', limit)} />}
        {actions.some(([show]) => show) && (
          <div className="actions">
            {actions.map(([show, action, title]) => show && (
              <button key={action} type="button" className={action === 'claim' || action === 'confirm' ? 'pill' : 'plain'}
                disabled={disabled(action)} onClick={() => choose(action)}>
                {title}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
