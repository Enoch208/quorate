import { football } from '@quorate/domain'

export type NewGame = {
  venue: string
  startsAt: string
  deadline: string
  total: string
  seed: 'empty' | 'nine' | 'eight'
}

export type GameAction =
  | { action: 'join'; limit: string }
  | { action: 'leave' | 'close' | 'cancel' | 'refund' | 'receive' }

export type PlayerView = {
  status: 'waiting' | 'booked' | 'released'
  limit: string
  held: string
  released: string
  paid: string
  owed: string
  received: string
}

export type GameView = NewGame & {
  id: string
  version: string
  captain: boolean
  state: 'open' | 'booked' | 'unfilled' | 'cancelled'
  count: number
  rates: { size: number; share: string }[]
  match: { size: number; share: string } | null
  me: PlayerView | null
  ledger: { collected: string; owed: string; refunded: string }
}

export const samples = { empty: 0, eight: football[2].size, nine: football[1].size }

export function interest({ count, seed }: Pick<GameView, 'count' | 'seed'>) {
  const total = samples[seed]
  return total ? `${count - total} interested · ${total} samples` : `${count} interested`
}

export function amount(value: string): bigint {
  if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(value)) throw new RangeError('Invalid test CKB amount')
  const [whole, decimal = ''] = value.split('.')
  return BigInt(whole + decimal.padEnd(8, '0'))
}
