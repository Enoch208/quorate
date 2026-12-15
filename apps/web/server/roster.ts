import { createHash, randomBytes } from 'node:crypto'
import { display, expand, football, plan, schedule } from '@quorate/domain'
import { amount, type GameAction, type GameView, type NewGame, type PlayerView } from '../lib/games'
import { GameError } from './inputs'

type Player = { actor: string; limit: bigint; paid: bigint; received: bigint }
export type Game = NewGame & {
  id: string
  owner: string
  state: GameView['state']
  players: Player[]
}

const rates = (game: NewGame) => schedule(amount(game.total), football.map(rate => rate.size))
const player = (actor: string, limit: bigint): Player => ({ actor, limit, paid: 0n, received: 0n })
const seated = (game: Game) => game.players.filter(p => p.paid > 0n)
const ceiling = (p: Player) => p.limit

export function create(input: NewGame, owner: string): Game {
  const [full, , minimum] = rates(input)
  const size = input.seed === 'nine' ? full.size - 1 : input.seed === 'eight' ? minimum.size : 0
  const players = Array.from({ length: size }, (_, index) =>
    player(`demo-${index}`, input.seed === 'nine' && index >= minimum.size - 1 ? full.share : minimum.share))
  return { ...input, id: randomBytes(24).toString('hex'), owner, state: 'open', players }
}

export function close(game: Game) {
  if (game.state !== 'open') throw closed()
  const { match } = plan(game.players.map(ceiling), rates(game))
  if (!match) {
    game.state = 'unfilled'
    return
  }
  const confirmed = game.players.filter(p => p.limit >= match.share).slice(0, match.size)
  for (const p of confirmed) p.paid = match.share
  game.state = 'booked'
}

function closed() {
  return new GameError(409, 'CLOSED', 'The invitation has closed. Refresh to see the outcome.')
}

function currentShare(game: Game) {
  if (game.state !== 'booked') return 0n
  const current = rates(game).find(rate => rate.size === seated(game).length)
  if (!current) throw new Error('Booked roster has no matching rate')
  return current.share
}

function join(game: Game, actor: string, requested: string, now: number) {
  const table = rates(game)
  const rate = table.find(item => display(item.share) === requested)
  if (!rate) throw new GameError(400, 'LIMIT', 'Choose one of the listed limits.')
  const existing = game.players.find(p => p.actor === actor)
  if (game.state === 'open' && existing) {
    existing.limit = rate.share
    return
  }
  const newcomer = player(actor, rate.share)
  if (game.state === 'booked') {
    if (existing?.paid) throw new GameError(409, 'ALREADY_BOOKED', 'You already have a place.')
    if (Date.parse(game.startsAt) <= now) throw closed()
    const group = seated(game)
    const next = table.find(item => item.size === group.length + 1)
    if (!next) throw new GameError(409, 'FULL', 'Every place has been booked.')
    if (rate.share < next.share) {
      throw new GameError(409, 'OVER_LIMIT', 'The current share is above your limit. Check the new price.')
    }
    const growth = expand(group.map(ceiling), [newcomer.limit], table)
    newcomer.paid = growth.after.share
    game.players = game.players.filter(p => p.actor !== actor)
  } else if (game.state !== 'open') {
    throw closed()
  } else if (game.players.length >= table[0].size) {
    throw new GameError(409, 'FULL', 'Every place has been taken.')
  }
  game.players.push(newcomer)
}

export function act(game: Game, actor: string, command: GameAction, now: number) {
  if (command.action === 'join') return join(game, actor, command.limit, now)
  if (command.action === 'leave') {
    if (game.state !== 'open') throw closed()
    game.players = game.players.filter(p => p.actor !== actor)
    return
  }
  if (command.action !== 'receive' && game.owner !== actor) {
    throw new GameError(403, 'CAPTAIN_ONLY', 'Only the captain can do that.')
  }
  if (command.action === 'close') return close(game)
  if (command.action === 'cancel') {
    if (game.state !== 'open') throw closed()
    game.state = 'cancelled'
    return
  }
  if (game.state !== 'booked') throw new GameError(409, 'NOT_BOOKED', 'The pitch has not been booked.')
  const share = currentShare(game)
  const recipients = seated(game).filter(p => command.action === 'refund' || p.actor === actor)
  if (!recipients.length) throw new GameError(403, 'NO_SEAT', 'You do not have a place in this game.')
  for (const p of recipients) p.received = p.paid - share
}

function format(rate: { size: number; share: bigint }) {
  return { size: rate.size, share: display(rate.share) }
}

export function view(game: Game, actor: string): GameView {
  const { id, owner, players, state, venue, seed, deadline, startsAt, total } = game
  const table = rates(game)
  const count = state === 'booked' ? seated(game).length : players.length
  const share = currentShare(game)
  const match = state === 'booked' ? { size: count, share }
    : state === 'open' ? plan(players.map(ceiling), table).match : null
  let collected = 0n
  let owed = 0n
  let refunded = 0n
  let me: PlayerView | null = null
  for (const p of players) {
    const due = p.paid ? p.paid - share - p.received : 0n
    collected += p.paid
    owed += due
    refunded += p.received
    if (p.actor !== actor) continue
    const held = state === 'open' ? p.limit : 0n
    me = {
      status: state === 'open' ? 'waiting' : p.paid ? 'booked' : 'released',
      limit: display(p.limit),
      held: display(held),
      released: display(p.limit - p.paid - held),
      paid: display(p.paid),
      owed: display(due),
      received: display(p.received),
    }
  }
  const quote = match ? format(match) : null
  const ledger = { collected: display(collected), owed: display(owed), refunded: display(refunded) }
  const version = createHash('sha256').update(JSON.stringify([id, state, count, quote, ledger, me])).digest('hex')
  return {
    id, venue, seed, deadline, startsAt, total, state, count, me, version,
    captain: owner === actor, rates: table.map(format), match: quote, ledger,
  }
}
