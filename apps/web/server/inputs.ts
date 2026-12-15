import type { GameAction, NewGame } from '../lib/games'

export class GameError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export function gameData(input: Record<string, unknown>, now: number): NewGame {
  const { venue, total, deadline, startsAt, seed } = input
  if (typeof venue !== 'string' || venue.trim().length < 2 || venue.trim().length > 80 ||
      Array.from(venue).some(char => char.charCodeAt(0) < 32)) {
    throw new GameError(400, 'VENUE', 'Enter a venue with 2 to 80 characters.')
  }
  if (!isTimestamp(startsAt) || !isTimestamp(deadline) ||
      Date.parse(deadline) <= now || Date.parse(deadline) >= Date.parse(startsAt)) {
    throw new GameError(400, 'TIMES', 'Choose a future deadline before kick-off.')
  }
  if (total !== '72.00' && total !== '108.00' && total !== '144.00') {
    throw new GameError(400, 'PITCH_FEE', 'Choose a listed pitch fee.')
  }
  if (seed !== 'empty' && seed !== 'nine' && seed !== 'eight') {
    throw new GameError(400, 'ROSTER', 'Choose how many demo players to start with.')
  }
  if (Object.keys(input).length !== 5) throw invalid()
  return {
    venue: venue.trim(),
    total,
    startsAt: new Date(startsAt).toISOString(),
    deadline: new Date(deadline).toISOString(),
    seed,
  }
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return false
  const day = value.slice(0, 10)
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day)
}

export function gameAction(input: Record<string, unknown>): GameAction {
  const { action, limit } = input
  const fields = Object.keys(input).length
  if (action === 'join' && typeof limit === 'string' && fields === 2) return { action, limit }
  if (fields === 1 && (action === 'close' || action === 'leave' || action === 'cancel' ||
    action === 'refund' || action === 'receive')) return { action }
  throw invalid()
}

export function invalid() {
  return new GameError(400, 'BAD_REQUEST', 'Check the game details and try again.')
}
