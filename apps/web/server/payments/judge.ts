import { display, football } from '@quorate/domain'
import type postgres from 'postgres'
import type { Command } from '../../lib/testnet.ts'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { lockPool } from '../maintenance/schema.ts'
import { Problem } from './booking.ts'
import { identify, players, type Profile } from './config.ts'
import { eligible } from './engine-model.ts'
import { decode, type RecordGame } from './journal.ts'
import { finished } from './practice.ts'
import type { DB } from './store.ts'

const denied = () => new Problem('Refresh to check your own game before continuing.')
const actions = ['publish', 'grant', 'practiceLineup', 'join', 'close', 'cancel', 'confirm', 'claim']

export function running(g: RecordGame, now: number) {
  const deadline = new Date(g.slot.deadline)
  const joining = g.engine.state === 'open' && g.engine.players.length < 10 && now < deadline.getTime()
  const update = joining
    ? `Another player has until ${deadline.toISOString().slice(11, 16)} UTC to join.`
    : 'Waiting for the holds and refunds to clear.'
  return `A game is running. ${update} This page updates automatically.`
}

export async function judgeStatus(db: DB | postgres.TransactionSql, p: Profile, now: number) {
  if (!p.judge) throw denied()
  const rows = await db`SELECT g.data, (j.recorded AT TIME ZONE 'UTC')::date=(now() AT TIME ZONE 'UTC')::date AS today
    FROM q_games g LEFT JOIN q_journal j ON j.game=g.id AND j.revision=0
    WHERE g.pool=${p.pool} ORDER BY g.changed DESC`
  if (rows.some(row => row.today === null)) throw new Problem('The payment history needs checking. New games are paused.')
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

export function mayJoin(g: RecordGame) {
  return g.engine.state === 'open' && !g.engine.players.some(player => player.id === 'P10') &&
    eligible(g.engine).length === 9 && !g.guideFailure
}

export function judgeAccess(
  p: Profile, actor: string, status: Awaited<ReturnType<typeof judgeStatus>>, session: string,
  token: string, id: string | null, input: Command | undefined, now: number,
) {
  if (!/^[a-f0-9]{64}$/.test(session) || identify(p, token, true) !== actor) throw denied()
  if (input && !actions.includes(input.action)) throw denied()
  const { games, active, limit } = status
  if (!id) {
    if (actor !== 'P01' || (input && input.action !== 'publish')) throw denied()
    if (active) throw new Problem(running(active, now))
    if (limit) throw new Problem(limit)
    return
  }
  const own = games.find(g => g.id === id && g.judgeSession === session)
  if (!own || (input && ('id' in input ? input.id : 'game' in input ? input.game : null) !== id)) throw denied()
  if (input?.action === 'join' && (actor !== 'P10' || !mayJoin(own)))
    throw new Problem('Wait for all nine teammates to have their limits held before joining.')
}
