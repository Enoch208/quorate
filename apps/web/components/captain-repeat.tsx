'use client'

import { fromLondonInput, toLondonInput } from '../lib/fixture-time'
import { useGame } from '../lib/game-client'
import { Arrow } from './brand'
import { CreateGame } from './captain-create'
import { GameShell } from './game-shell'

const hour = 3_600_000
const week = 7 * 24 * hour

function nextKickoff(startsAt: string, lead: number) {
  const earliest = Date.now() + lead * hour
  const local = Date.parse(`${toLondonInput(new Date(startsAt))}:00Z`)
  const weeks = Math.max(1, Math.floor((earliest - local) / week) + 1)
  for (let time = local + weeks * week; time < Date.UTC(10000, 0, 1); time += week) {
    const start = new Date(time).toISOString().slice(0, 16)
    if (Date.parse(fromLondonInput(start)) > earliest) return start
  }
  return ''
}

export function RepeatGame({ id }: { id: string }) {
  const { game, error, refresh } = useGame(id)
  if (!game) {
    return (
      <GameShell title="Play again.">
        {error ? <><p role="alert">{error}</p><button className="plain" type="button" onClick={refresh}>Try again</button></>
          : <p role="status">Loading your game details…</p>}
      </GameShell>
    )
  }
  if (!game.captain || game.state === 'open') {
    return (
      <GameShell title="Play again.">
        <p>{game.captain ? 'You can repeat this game after the invitation closes.' : 'Only the captain can repeat this game.'}</p>
        <div className="actions"><a className="pill" href="/dashboard/games">My games <Arrow /></a></div>
      </GameShell>
    )
  }
  const { venue, total, startsAt, deadline } = game
  const lead = (Date.parse(startsAt) - Date.parse(deadline)) / hour
  const start = nextKickoff(startsAt, lead)
  return <CreateGame key={id} previous={{ venue, total, start, lead }} />
}
