'use client'

import RefreshCwIcon from '@hugeicons/core-free-icons/RefreshCwIcon'
import FootballPitchIcon from '@hugeicons/core-free-icons/FootballPitchIcon'
import { Icon } from './icon'
import { useRef, useState } from 'react'
import { useGame } from '../lib/game-client'
import { amount, type GameView } from '../lib/games'
import { Arrow } from './brand'
import { CaptainInvite } from './captain-invite'
import { focusBooking, GameShell, Places } from './game-shell'
import { Ledger } from './receipt'

const titles = {
  open: 'Invite your team.',
  booked: 'Demo booking complete.',
  unfilled: 'The game is off.',
  cancelled: 'Game cancelled.',
}

type Decision = { action: 'close' | 'cancel'; version: string }

function Roster({ game }: { game: GameView }) {
  const [full] = game.rates
  if (game.match) {
    const left = game.count - game.match.size
    return (
      <p role="status">
        <b>{game.match.size} players</b> can book for <b>{game.match.share}&nbsp;test&nbsp;CKB each</b>.
        {left > 0 && ` Closing now would leave ${left} ${left === 1 ? 'player' : 'players'} without a place. We release unused holds without charge.`}
      </p>
    )
  }
  const minimum = game.rates[game.rates.length - 1]
  if (game.count < minimum.size) {
    return (
      <p role="status">
        You need at least <b>{minimum.size} players</b> to book. Each player sets a private limit.
        If no split works by the deadline, nobody pays.
      </p>
    )
  }
  const needed = full.size - game.count
  return (
    <p role="status">
      {needed === 1 ? 'One more player brings' : `${needed} more players would bring`} everyone’s share
      to <b>{full.share}&nbsp;test&nbsp;CKB</b>. If no split works by the deadline, nobody pays.
    </p>
  )
}

function Outcome({ game }: { game: GameView }) {
  const { collected, owed, refunded } = game.ledger
  const pending = amount(owed) > 0n
  return (
    <>
      <p role="status">
        {game.match ? <>The share is <b>{game.match.share}&nbsp;test&nbsp;CKB</b> each.</> : 'Nobody paid.'}
        {game.state === 'booked' && ' No venue was contacted.'}
        {pending && ' The venue owes earlier players the difference. Players can simulate receipt individually or you can simulate all refunds.'}
        {game.state === 'unfilled' && ' No group could split the pitch fee within everyone’s limits.'}
        {game.state !== 'booked' && ' All holds were released without charge.'}
      </p>
      <Ledger rows={game.state === 'booked' ? [
        ['Total collected', amount(collected)],
        ['Refunds owed', amount(owed)],
        ['Refunds received by players', amount(refunded)],
        [pending ? 'Venue will keep' : 'Venue keeps', amount(collected) - amount(refunded) - amount(owed)],
      ] : [['Venue received', amount(collected)]]} />
      <p className="fine">Team totals in test CKB.</p>
    </>
  )
}

export function ManageGame({ id }: { id: string }) {
  const { game, error, busy, refresh, act } = useGame(id)
  const [decision, setDecision] = useState<Decision | null>(null)
  const cancel = decision?.action === 'cancel'
  const prompt = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)

  async function confirm(action: Decision['action'] | 'refund') {
    if (await act({ action })) {
      setDecision(null)
      focusBooking()
    }
  }

  function toggle(next: Decision['action'] | null) {
    if (!game) return
    setDecision(next ? { action: next, version: game.version } : null)
    requestAnimationFrame(() => {
      const focus = next ? prompt.current?.querySelector('button')
        : controls.current?.querySelector<HTMLButtonElement>(`[data-action="${decision?.action}"]`)
      focus?.focus()
    })
  }

  if (!game) {
    return (
      <GameShell title={error ? 'Game unavailable.' : 'Opening your game…'}>
        {error ? <><p role="alert">{error}</p><button className="plain" type="button" onClick={refresh}>Try again</button></>
          : <p role="status">Checking the latest player count…</p>}
      </GameShell>
    )
  }
  const link = `/join/${encodeURIComponent(id)}`
  if (!game.captain) {
    return (
      <GameShell title="Looking for the game?" game={game}>
        <p>Only the captain can manage this game. Use the browser you created it in, or open the invitation.</p>
        <div className="actions"><a className="pill" href={link}>Open invitation <Arrow /></a></div>
      </GameShell>
    )
  }

  const open = game.state === 'open'
  const booked = game.state === 'booked'
  const canInvite = game.count < game.rates[0].size && (open || (booked && Date.parse(game.startsAt) > Date.now()))
  const pending = amount(game.ledger.owed) > 0n
  const title = open && game.match ? 'Ready to book.' : titles[game.state]
  const changed = decision && decision.version !== game.version
  return (
    <GameShell title={title} game={game}>
      <div className="captain">
        <div className="back-row">
          <h2><Icon icon={FootballPitchIcon} />Captain view</h2>
          <button type="button" onClick={refresh} disabled={busy}><Icon icon={RefreshCwIcon} /> Refresh</button>
        </div>
        {(open || canInvite) && <Places seed={game.seed} count={game.count} organising={!game.me} />}
        {open ? <Roster game={game} /> : <Outcome game={game} />}
        {error && <p role="alert" className="captain-error">{error}</p>}
        {open && changed && <p role="alert">The group changed. Check the new split before you continue.</p>}
        {open && decision && !changed ? (
          <div ref={prompt} className="captain-confirm">
            <p>{cancel || !game.match
              ? 'This ends the invitation and releases all holds. Nobody will be charged.'
              : 'This demo collects the selected players’ shares and releases unused holds. No venue is contacted. You can’t undo this step.'}</p>
            <div className="actions">
              <button type="button" className="pill" disabled={busy} onClick={() => confirm(decision.action)}>
                {busy ? 'Closing…' : cancel ? 'Confirm cancellation' : game.match ? 'Confirm booking' : 'Close without booking'}
              </button>
              <button type="button" disabled={busy} className="plain" onClick={() => toggle(null)}>Keep invitation open</button>
            </div>
          </div>
        ) : (
          <div ref={controls} className="captain-controls">
            {canInvite && <CaptainInvite id={id} />}
            {open && !game.match && <p className="fine">Closing now would end the invitation without a booking.</p>}
            {booked && canInvite && <p className="fine">Players can still join until kick-off. Each new player lowers everyone’s share.</p>}
            <div className="actions">
              {open && game.match && <button type="button" data-action="close" className="pill" disabled={busy} onClick={() => toggle('close')}>Close now</button>}
              {pending && <button className="pill" type="button" disabled={busy} onClick={() => confirm('refund')}>
                {busy ? 'Updating…' : 'Simulate all refunds'} <Arrow />
              </button>}
              {game.me ? (
                <a className={open || pending ? 'plain' : 'pill'} href={open ? link : `/receipts/${encodeURIComponent(id)}`}>
                  {open ? 'Manage my place' : 'View my receipt'} <Arrow />
                </a>
              ) : canInvite && <a className={game.match && open || pending ? 'plain' : 'pill'} href={link}>Join as a player <Arrow /></a>}
              {open && !game.match && <button type="button" data-action="close" className="plain" disabled={busy} onClick={() => toggle('close')}>Close now</button>}
              {open && <button type="button" data-action="cancel" className="plain" disabled={busy} onClick={() => toggle('cancel')}>Cancel game</button>}
              {!open && <a className={!pending && !game.me && !canInvite ? 'pill' : 'plain'} href={`/games/${encodeURIComponent(id)}/again`}>Play again <Arrow /></a>}
            </div>
          </div>
        )}
      </div>
    </GameShell>
  )
}
