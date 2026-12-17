import ReceiptTextIcon from '@hugeicons/core-free-icons/ReceiptTextIcon'
import LockKeyholeIcon from '@hugeicons/core-free-icons/LockKeyholeIcon'
import { Icon } from './icon'
import { display } from '@quorate/domain'
import { useState } from 'react'
import { amount, type GameView, interest, type PlayerView } from '../lib/games'
import { Arrow } from './brand'
import { Disclosure } from './disclosure'
import type { PlayerControls } from './player-game'
import { Ledger } from './receipt'

function LimitChoice({ game, busy, act, cancel }: PlayerControls & { cancel?: () => void }) {
  const { me, count, rates } = game
  const [limit, setLimit] = useState(me?.limit ?? rates[0].share)
  const players = me ? count : count + 1
  const selected = rates.find((rate) => rate.share === limit) ?? rates[0]
  const possible = rates.find((rate) => rate.size === players)
  const needed = Math.max(0, selected.size - players)
  const excluded = !me && needed > 0 && game.match && amount(game.match.share) > amount(limit)

  return (
    <>
      <p>
        {possible
          ? <>Splitting the fee between {players} would cost <b>{possible.share}&nbsp;test&nbsp;CKB each</b>.</>
          : <>A full team pays <b>{rates[0].share}&nbsp;test&nbsp;CKB each</b>. Smaller groups pay more.</>}
        {' '}You only pay if you get a place when joining closes.
      </p>
      <fieldset disabled={busy}>
        <legend><Icon icon={LockKeyholeIcon} /> What’s the most you’ll pay?</legend>
        <div className="options">
          {rates.map(({ size, share }) => (
            <label key={size}>
              <input type="radio" name="limit" checked={limit === share} onChange={() => setLimit(share)} />
              <b>{share}</b>
              <span>{size}{size < rates[0].size ? '+' : ''} players</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="fine" aria-live="polite">
        <b>Held on joining · {limit}&nbsp;test&nbsp;CKB. Paid now · {display(0n)}.</b>{' '}
        {needed > 0 ? <>
          {excluded && game.match
            ? `${game.match.size} can book without you. You need ${selected.size} players to qualify.`
            : `You need at least ${needed} more ${needed === 1 ? 'player' : 'players'}.`}
          {' '}If joining closes now, you get no place and your hold is released.
        </> : 'We release any unused hold without charge.'} The captain can close early.
      </p>
      <p className="fine">Teammates don’t see your limit. Return in this browser.</p>
      <Disclosure title="When can I change my mind?">
        <p>
          Return in this browser to change your limit or leave before the captain closes the game or the deadline passes.
          If you miss out, your hold is released without charge. If more join after you pay, your share falls automatically. Your receipt shows what the venue owes.
        </p>
      </Disclosure>
      <div className="actions">
        <button className="pill" type="button" disabled={busy} onClick={() => act({ action: 'join', limit })}>
          {busy ? 'Saving…' : me ? 'Save limit' : `Join for up to ${limit} test CKB`} <Arrow />
        </button>
        {cancel && <button className="plain" type="button" onClick={cancel} disabled={busy}>Cancel</button>}
      </div>
    </>
  )
}

function waitingStatus({ match, count, rates, seed }: GameView, me: PlayerView) {
  if (!match) return 'The team needs more players who can pay the same share.'
  if (amount(match.share) > amount(me.limit)) {
    const split = rates.find(rate => rate.size === count)
    const required = rates.find(rate => rate.share === me.limit)
    const reason = split && required
      ? `Splitting between ${count} would cost ${split.share} each. Your ${me.limit} limit needs ${required.size} players. `
      : 'The share exceeds your limit. '
    return `${interest({ count, seed })}. ${match.size} can book at ${match.share} test CKB each. ${reason}If joining closes now, you get no place. We release your hold without charge.`
  }
  return `You qualify with ${match.size} players at ${match.share} test CKB each. You pay only if you get a place when joining closes.`
}

function Waiting({ game, me, busy, act, leave }: PlayerControls & { me: PlayerView; leave: () => void }) {
  const [mode, setMode] = useState<'waiting' | 'edit' | 'leave'>('waiting')
  function changeMode(next: typeof mode) {
    setMode(next)
    const selector = next === 'edit' ? 'input:checked' : next === 'leave' ? '[data-keep]' : `[data-mode="${mode}"]`
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.player-view ${selector}`)?.focus())
  }
  const reset = () => changeMode('waiting')
  if (mode === 'edit') {
    const save: PlayerControls['act'] = async (input) => {
      const result = await act(input)
      if (result) setMode('waiting')
      return result
    }
    return <LimitChoice game={game} busy={busy} act={save} cancel={reset} />
  }
  if (mode === 'leave') {
    return (
      <>
        <p id="leave-note">Leave the game? Your hold of <b>{me.held}&nbsp;test&nbsp;CKB</b> will be released and your place will open up.</p>
        <div className="actions">
          <button className="pill" type="button" disabled={busy} onClick={leave}>Leave and release {me.held} test CKB</button>
          <button className="plain" type="button" data-keep aria-describedby="leave-note" disabled={busy} onClick={reset}>Keep my place</button>
        </div>
      </>
    )
  }
  return (
    <>
      <p role="status">{waitingStatus(game, me)}</p>
      <div className="statement-heading"><h2><Icon icon={LockKeyholeIcon} />Your hold</h2><span>test CKB</span></div>
      <Ledger rows={[['Your private limit', amount(me.limit)], ['Held for you', amount(me.held)]]} />
      <p className="fine">You can edit your limit or leave before the deadline. The captain can close early.</p>
      <div className="actions">
        <button className="pill" type="button" data-mode="edit" onClick={() => changeMode('edit')}>Edit limit</button>
        <button className="plain" type="button" data-mode="leave" onClick={() => changeMode('leave')}>Leave game</button>
        <a className="plain" href={`/receipts/${game.id}`}><Icon icon={ReceiptTextIcon} />View receipt</a>
      </div>
    </>
  )
}

function outcome(game: GameView) {
  if (game.state === 'cancelled') return 'The captain cancelled the game. All holds were released without charge.'
  if (game.state === 'unfilled') return 'The team couldn’t agree on an equal share. Nobody paid.'
  if (game.me?.status === 'released') return 'The booked price was above your limit. You didn’t get a place. Your hold was released without charge.'
  if (!game.me) return 'This invitation is closed to new players.'
  if (amount(game.me.owed) > 0n) return 'Your share fell automatically. The venue owes you the difference. Open your receipt to simulate receiving it.'
  if (amount(game.me.received) > 0n) return 'The demo shows the venue paid you back. Check your receipt for the new cost.'
  if (game.count === game.rates[0].size || Date.parse(game.startsAt) <= Date.now()) {
    return `You paid ${game.me.paid} test CKB. Your receipt shows how the team split the cost.`
  }
  return `You paid ${game.me.paid} test CKB. If more players join, your share falls automatically. Check your receipt for what the venue owes you.`
}

export function PlayerInvite({ game, busy, act }: PlayerControls) {
  const [released, setReleased] = useState('')
  const { me, state, rates, count } = game
  const receipt = `/receipts/${game.id}`
  if (state === 'open') {
    if (me) {
      async function leave() {
        if (me && await act({ action: 'leave' })) setReleased(me.held)
      }
      return <Waiting game={game} me={me} busy={busy} act={act} leave={leave} />
    }
    if (count < rates[0].size) {
      return (
        <>
          {released && <p role="status" className="player-left">You left the game. {released}&nbsp;test&nbsp;CKB released.</p>}
          <LimitChoice game={game} busy={busy} act={act} />
        </>
      )
    }
  }

  const next = rates.find((rate) => rate.size === count + 1)
  if (state === 'booked' && me?.status !== 'booked' && next && Date.parse(game.startsAt) > Date.now()) {
    return (
      <>
        {me && <p>{outcome(game)}</p>}
        <p>
          Join before kick-off for <b>{next.share}&nbsp;test&nbsp;CKB</b>. The pitch is booked, so you’ll pay as soon as you join.
        </p>
        <p className="fine">
          Teammates don’t see your limit. Return in this browser. You can’t withdraw after joining a booked game.
          {next.size < rates[0].size && ' If more players join, the venue owes you the difference.'}
        </p>
        <div className="actions">
          <button type="button" className="pill" disabled={busy} onClick={() => act({ action: 'join', limit: next.share })}>
            Join for {next.share} test CKB <Arrow />
          </button>
          {me && <a className="plain" href={receipt}>View receipt</a>}
        </div>
      </>
    )
  }

  return (
    <>
      <p>{outcome(game)}</p>
      <div className="actions">
        <a className="pill" href={me ? receipt : '/dashboard/games'}>{me ? 'View receipt' : 'See my games'} <Arrow /></a>
      </div>
    </>
  )
}
