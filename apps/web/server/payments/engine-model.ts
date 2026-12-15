import { football, plan } from '@quorate/domain'
import { exactEightRates, reducedRates } from '../../lib/price.ts'
import type { CombineRecord } from '../../lib/combine.ts'

export type Leg = {
  id: string
  player: string
  kind: 'hold' | 'refund' | 'compensation'
  amount: bigint
  decision: 'hold' | 'settle' | 'cancel'
  status: 'new' | 'pending' | 'held' | 'paid' | 'released' | 'unknown'
  dispatched: boolean
  originalDecision?: 'settle'
  verified?: boolean
  allocated?: boolean
  replacement?: true
}

export type Player = {
  id: string
  limit: bigint
  active: boolean
  basis: bigint
  holds: string[]
  seatVersion?: number
}

export type Replacement = {
  owner: string
  basis: bigint
  deadline: number
  offer?: { candidate: string; until: number; accepted?: true }
}

export type Engine = {
  exactEight?: true
  reduced?: true
  combine?: CombineRecord
  state: 'open' | 'settling' | 'funded' | 'booked' | 'admitting' | 'admission-funded' | 'recovering'
    | 'unfilled' | 'cancelled' | 'rejected'
  legs: Leg[]
  players: Player[]
  batch: { late: boolean; share: bigint } | null
  expired: boolean
  waitlist?: string[]
  replacement?: Replacement
  transfers?: { from: string; to: string; rank: number; basis: bigint; payment: string; payout: string }[]
}

export type Action =
  | { type: 'join'; player: string; limit: bigint }
  | { type: 'leave'; player: string }
  | { type: 'close' | 'cancel' | 'confirm' | 'reject' | 'sync' | 'expire' }

export const rates = (engine: Engine) => engine.exactEight ? exactEightRates : engine.reduced ? reducedRates : football
export const seats = (engine: Engine) => engine.players.filter(player => player.basis > 0n)
export function candidates(engine: Engine) {
  const offer = engine.replacement?.offer
  return engine.players.filter(player => player.active && (!offer?.accepted || player.id === offer.candidate))
}
export const bundle = (engine: Engine, player: Player) => engine.legs.filter(leg => player.holds.includes(leg.id))
export const terminal = (leg: Leg) => leg.status === 'paid' || leg.status === 'released'
export const eligible = (engine: Engine) => candidates(engine).filter(player =>
  player.holds.length > 0 && bundle(engine, player).every(leg => leg.status === 'held' && leg.decision === 'hold'))
export const quote = (engine: Engine) => plan(eligible(engine).map(player => player.limit), rates(engine)).match

export function add(engine: Engine, player: string, kind: Leg['kind'], amount: bigint) {
  if (amount <= 0n) throw new Error('Payment amounts must be positive.')
  const id = `leg-${engine.legs.length + 1}`
  engine.legs.push({
    id, player, kind, amount, status: 'new', dispatched: false, decision: kind === 'hold' ? 'hold' : 'settle',
  })
  return id
}

export function cancelHolds(engine: Engine, player: Player) {
  for (const leg of bundle(engine, player)) {
    if (leg.decision === 'hold') leg.decision = 'cancel'
  }
  player.active = false
}

export function canJoin(engine: Engine, id: string) {
  if (engine.exactEight && (engine.state !== 'open' || !/^P(0[1-9]|10)$/.test(id))) return false
  if (id === 'P11' || engine.replacement || engine.waitlist?.includes(id)) return false
  if (!id || engine.expired || (engine.state !== 'open' && engine.state !== 'booked')) return false
  if (engine.legs.some(leg => leg.player === id && leg.kind === 'hold' && !terminal(leg))) return false
  const used = engine.players.filter(player => player.active || player.basis > 0n)
  return used.length < rates(engine)[0].size && !used.some(player => player.id === id)
}

export const canLeave = (engine: Engine, player?: Player) =>
  Boolean(player?.active) && (engine.state === 'open' || engine.state === 'booked')
export const canDecide = (engine: Engine) =>
  engine.state === 'funded' || engine.state === 'admission-funded'
