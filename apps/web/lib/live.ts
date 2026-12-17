import type { LiveGame, Proof, Slot } from './testnet.ts'

export type Play = { action: 'start' } | { action: 'join'; id: string; version: number; limit: string }

export type Receipt = Pick<LiveGame, 'id' | 'version' | 'limit' | 'held' | 'paid' | 'released' | 'received' | 'owed' | 'canJoin'> & {
  proofs: (Proof & { yours: boolean })[]
}

export type Progress = {
  slot: Slot
  state: LiveGame['state']
  reserved: boolean
  booked: boolean
  complete: boolean
  players: number
  pending: number
  high: number
  low: number
  held: string
  collected: string
  released: string
  refunded: string
  owed: string
  paidCount: number
  releaseCount: number
  refundCount: number
  checked: string | null
  issue: string | null
}

export type LiveView = {
  available: boolean
  reason: string | null
  current?: Progress
  receipt?: Receipt
  watching?: Progress
  previous?: Progress
}
