'use client'

import ArrowLeft02Icon from '@hugeicons/core-free-icons/ArrowLeft02Icon'
import { Icon } from './icon'
import { useGame } from '../lib/game-client'
import { amount, type GameAction, type GameView } from '../lib/games'
import { focusBooking, GameShell, Places } from './game-shell'
import { PlayerInvite } from './player-invite'
import { PlayerReceipt } from './player-receipt'

export type PlayerControls = {
  game: GameView
  busy: boolean
  act: (action: GameAction) => Promise<GameView | null>
}

function title(game: GameView, receipt: boolean) {
  const { me, state, count, rates } = game
  if (receipt && !me) return 'No receipt found.'
  if (me?.status === 'booked') {
    if (amount(me.owed) > 0n) return `You’re owed ${me.owed}\u00a0test\u00a0CKB.`
    if (amount(me.received) > 0n) return `You received ${me.received}\u00a0test\u00a0CKB.`
    return 'Your place is booked.'
  }
  if (state === 'cancelled') return 'The game was cancelled.'
  if (state === 'unfilled') return 'The game is off.'
  if (me?.status === 'waiting') return 'You’re on the list.'
  if (me?.status === 'released') return 'Your hold was released.'
  if (state === 'booked' && Date.parse(game.startsAt) <= Date.now()) return 'Joining has closed.'
  const remaining = rates[0].size - count
  if (!remaining) return 'The team is full.'
  if (remaining === 1) return 'One place left.'
  return state === 'open' ? 'Join the game.' : 'Join a booked game.'
}

export function PlayerGame({ id, receipt = false }: { id: string; receipt?: boolean }) {
  const { game, error, busy, refresh, act } = useGame(id)

  async function submit(input: GameAction) {
    const result = await act(input)
    if (result) focusBooking()
    return result
  }

  if (!game) {
    return (
      <GameShell title={receipt ? 'Your receipt' : 'Game invitation'}>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <div className="actions">
              <button type="button" className="pill" disabled={busy} onClick={refresh}>Try again</button>
              <a className="plain" href="/dashboard/games">My games</a>
            </div>
          </>
        ) : <p role="status">Loading your {receipt ? 'receipt' : 'invitation'}…</p>}
      </GameShell>
    )
  }

  const controls = { game, busy, act: submit }
  return (
    <GameShell title={title(game, receipt)} game={game}>
      <div className="player-view">
        {error && (
          <div className="player-error" role="alert">
            {error}
            <button type="button" onClick={refresh} disabled={busy} className="plain">Refresh</button>
          </div>
        )}
        {!receipt && (game.state === 'open' || (game.state === 'booked' && Date.parse(game.startsAt) > Date.now())) &&
          <Places seed={game.seed} count={game.count} />}
        {receipt ? <PlayerReceipt {...controls} /> : <PlayerInvite {...controls} />}
        {(receipt ? game.me : game.captain) && (
          <a className="plain player-back" href={receipt ? `/join/${game.id}` : `/games/${game.id}`}>
            <Icon icon={ArrowLeft02Icon} />{receipt ? 'Back to the game' : 'Manage game'}
          </a>
        )}
        <p className="fine player-context">
          {receipt && game.seed !== 'empty' && `This demo started with ${game.seed} sample players. `}
          This is a simulation in test CKB. No money moves.
        </p>
      </div>
    </GameShell>
  )
}
