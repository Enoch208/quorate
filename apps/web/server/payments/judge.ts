import { display, football } from '@quorate/domain'
import type postgres from 'postgres'
import type { Command, LiveGame, TestnetView } from '../../lib/testnet.ts'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { lockPool } from '../maintenance/schema.ts'
import { Problem } from './booking.ts'
import { identify, players, type Profile } from './config.ts'
import { projection } from './engine.ts'
import { eligible } from './engine-model.ts'
import { decode, type RecordGame } from './journal.ts'
import { finished } from './practice.ts'
import type { DB } from './store.ts'

const denied = () => new Problem('Use your own judge session and its practice game.')
const actions = ['publish', 'grant', 'practiceLineup', 'join', 'leave', 'close', 'cancel', 'confirm', 'reject', 'claim']

function running(g: RecordGame, now: number) {
  const end = g.engine.state === 'open' ? Date.parse(g.slot.deadline) :
    ['settling', 'funded'].includes(g.engine.state) ? Date.parse(g.inventory?.expiresAt ?? g.slot.startsAt) : now
  const minutes = Math.max(1, Math.ceil((end - now) / 60000))
  return `A game is running. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
}

export async function judgeStatus(db: DB | postgres.TransactionSql, p: Profile, now: number) {
  if (!p.judge) throw denied()
  const rows = await db`SELECT g.data, (j.recorded AT TIME ZONE 'UTC')::date=(now() AT TIME ZONE 'UTC')::date AS today
    FROM q_games g LEFT JOIN q_journal j ON j.game=g.id AND j.revision=0
    WHERE g.pool=${p.pool} ORDER BY g.changed DESC`
  if (rows.some(row => row.today === null)) throw new Problem('The judge game history needs an operator check.')
  const games = rows.map(row => decode(row.data))
  const active = games.find(game => !finished(game, now))
  const limit = rows.filter(row => row.today).length >= p.judge.dailyGames
    ? 'Today’s game limit has been reached. Try again after midnight UTC.' : null
  return { games, active, limit }
}

export async function protectJudgePublish(tx: postgres.TransactionSql, p: Profile, g: RecordGame) {
  if (!g.judgeSession || g.pool !== p.pool || g.owner !== 'P01' || !g.inventory?.practice) throw denied()
  await lockPool(tx, p.pool)
  const now = Date.now()
  const { active, limit } = await judgeStatus(tx, p, now)
  if (active) throw new Problem(running(active, now))
  if (limit) throw new Problem(limit)
}

export async function checkJudgeCapacity(p: Profile) {
  const channels = createFiber(p.nodes, testnetChain)
  const maximum = football[2].share
  try {
    await Promise.all(players.map(actor => channels.ready(actor, 'V', maximum)))
  } catch (cause) {
    throw new Problem(`Each prepared wallet needs a working channel with ${display(maximum)} test CKB available. Ask the team to check capacity.`, { cause })
  }
}

function mayJoin(g: RecordGame, actor: string) {
  return actor === 'P10' && g.engine.state === 'open' && eligible(g.engine).length === 9
}

export function judgeAccess(
  p: Profile, view: TestnetView, status: Awaited<ReturnType<typeof judgeStatus>>, session: string,
  token: string, id: string | null, input: Command | undefined, now: number,
) {
  const actor = view.actor
  if (!actor || !session || !token.endsWith('.practice') || identify(p, token, true) !== actor) throw denied()
  view.judge = true
  const { games, active, limit } = status
  if (input && !actions.includes(input.action)) throw denied()
  const target = input && 'id' in input ? input.id : input && 'game' in input ? input.game : id
  const own = target && games.find(g => g.id === target && g.judgeSession === session)
  if (!own && active && active.judgeSession !== session) {
    view.reason = running(active, now)
    if (input) throw new Problem(view.reason)
    const { count, pendingCount } = projection(active.engine, '')
    view.running = { state: active.engine.state, count, pendingCount }
    return false
  }
  if (target || (input && input.action !== 'publish')) {
    if (!own || (id && target !== id)) throw denied()
    if (input?.action === 'join' && !mayJoin(own, actor)) throw new Problem('Wait for nine verified players before joining as P10.')
    if (input?.action === 'leave' && actor !== 'P10') throw denied()
  } else if (!active && actor === 'P01' && limit) {
    if (input) throw new Problem(limit)
    view.reason = limit
  }
  return true
}

export function judgeReceipt(g: RecordGame, actor: string, game: LiveGame) {
  game.canJoin &&= mayJoin(g, actor)
  game.canLeave &&= actor === 'P10'
  delete game.replacement
  game.totals.released = display(g.engine.legs.reduce((total, leg) =>
    leg.kind === 'hold' && leg.status === 'released' && leg.verified ? total + leg.amount : total, 0n))
  return game
}
