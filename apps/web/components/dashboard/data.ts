import { amount, type GameView } from '../../lib/games'

export function fixtureLink(game: GameView) {
  if (game.captain) return `/games/${game.id}`
  return game.state === 'open' ? `/join/${game.id}` : `/receipts/${game.id}`
}

export function due(game: GameView) {
  return amount(game.captain ? game.ledger.owed : game.me?.owed ?? '0')
}

export function active(game: GameView) {
  return game.state === 'open' || (game.state === 'booked' && Date.parse(game.startsAt) > Date.now() &&
    (game.captain || game.me?.status === 'booked'))
}

export function nextAction(games: GameView[]) {
  const payment = games.find(game => due(game) > 0n)
  return payment ?? games.find(game => game.captain && game.state === 'open' && game.match) ?? games.find(active)
}

export function status(game: GameView) {
  if (game.state === 'cancelled') return 'Cancelled'
  if (game.state === 'unfilled') return 'No booking'
  if (game.state === 'open') {
    if (game.captain) return game.match ? 'Ready to book' : 'Inviting players'
    return 'On the list'
  }
  if (game.me?.status === 'released' && !game.captain) return 'Hold released'
  if (due(game)) return 'Refund due'
  return Date.parse(game.startsAt) > Date.now() ? 'Booked' : 'Past game'
}
