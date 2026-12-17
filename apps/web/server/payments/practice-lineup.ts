import { createHmac, timingSafeEqual } from 'node:crypto'
import { regularTotal } from '../../lib/price.ts'
import { display, football } from '@quorate/domain'
import type { PracticeLineupCommand, PracticeLineupView } from '../../lib/practice-lineup.ts'
import { closes } from './admission-pass.ts'
import { command, Problem, render, validId } from './booking.ts'
import { digest, identify, type Profile } from './config.ts'
import { decode, type RecordGame } from './journal.ts'
import { type DB, revise } from './store.ts'
import { checkWeeklyJoin, weeklyRevisions } from './weekly.ts'
import { exposure } from './weekly-model.ts'

const plan = [
  { accounts: ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07'], cap: football[2].share },
  { accounts: ['P08', 'P09'], cap: football[0].share },
]
const groups = plan.map(({ accounts, cap }) => ({
  accounts, limit: display(cap), total: display(cap * BigInt(accounts.length)),
}))
const maximum = display(plan.reduce((sum, group) => sum + group.cap * BigInt(group.accounts.length), 0n))
const share = display(football[0].share)
const players = groups.flatMap(group => group.accounts.map(player => ({ player, limit: group.limit })))
const expired = () => new Problem('Review the empty practice game and all nine wallet limits again.')

function eligible(p: Profile, g: RecordGame, actor: string, token: string, online: boolean, now: number) {
  const { engine, inventory } = g
  return online && g.slot.total === regularTotal && !engine.reduced && !g.slot.reduction && actor === 'P01' && token.endsWith('.practice') && !p.operatorDesk && p.practiceDigest &&
    (p.walletOrigin || p.judge) && p.inventory?.practice === true && identify(p, token, true) === actor &&
    g.pool === p.pool && g.owner === actor && !g.reference && !g.lease &&
    inventory?.practice === true && inventory.status === 'leased' && g.slot.inventory?.practice === true &&
    engine.state === 'open' && !engine.combine && !engine.players.length && !engine.legs.length && !g.attempts.length &&
    players.every(({ player }) => p.nodes[player] && p.codes[player]) && render(g, actor, now, online).canJoin
}

function authorise(p: Profile, g: RecordGame, token: string, until: number, revisions: Map<string, number>) {
  const approvals = players.map(({ player, limit }) => [player, p.nodes[player].key, limit, revisions.get(player)])
  const terms = ['practice-lineup-v2', digest(token), p.pool, g.id, g.version, g.slot, g.inventory,
    p.nodes.V.key, approvals, maximum, '0.00', until]
  return createHmac('sha256', p.key).update(JSON.stringify(terms)).digest('hex')
}

export async function previewLineup(
  db: DB, p: Profile, g: RecordGame, actor: string, token: string, online: boolean, now: number,
): Promise<PracticeLineupView | undefined> {
  if (!eligible(p, g, actor, token, online, now)) return
  const revisions = await weeklyRevisions(db, p.pool)
  const until = Math.min(now + 300_000, Date.parse(g.slot.deadline), Number(token.split('.')[1]))
  return {
    groups, maximum, share, expiresAt: new Date(until).toISOString(),
    approval: `${until}.${authorise(p, g, token, until, revisions)}`,
  }
}

function verify(
  p: Profile, g: RecordGame, actor: string, token: string, online: boolean, input: PracticeLineupCommand,
  revisions: Map<string, number>,
) {
  const now = Date.now()
  const until = Number(input.approval.split('.')[0])
  if (g.version !== input.version || !eligible(p, g, actor, token, online, now) || until <= now ||
    !timingSafeEqual(Buffer.from(input.approval.slice(14)), Buffer.from(authorise(p, g, token, until, revisions)))) throw expired()
}

export async function prepareLineup(
  db: DB, p: Profile, actor: string, token: string, online: boolean, input: PracticeLineupCommand,
) {
  if (!validId(input.game) || !Number.isSafeInteger(input.version) || input.accepted !== true ||
    typeof input.approval !== 'string' || !/^\d{13}\.[0-9a-f]{64}$/.test(input.approval) ||
    input.action !== 'practiceLineup' || Object.keys(input).length !== 5) throw expired()
  const result = await revise(db, p.pool, input.game, actor, input.action, async (g, tx) => {
    const revisions = await weeklyRevisions(tx, p.pool)
    verify(p, g, actor, token, online, input, revisions)
    try {
      for (const { player, limit } of players) await checkWeeklyJoin(tx, g, player, limit, revisions.get(player))
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      throw new Problem('A practice wallet has a conflict. Check weekly schedules and other bookings before trying again.')
    }
    const other = await tx`SELECT data FROM q_games WHERE pool=${p.pool} AND id<>${g.id}`
    for (const row of other) {
      const game = decode(row.data)
      if (Date.parse(game.slot.startsAt) < closes(g) && Date.parse(g.slot.startsAt) < closes(game) &&
        players.some(({ player }) => exposure(game, player).joined))
        throw new Problem('One of these practice wallets already has a game at this time.')
    }
    const [worker] = await tx`SELECT ready FROM q_workers WHERE pool=${p.pool}
      AND heartbeat > clock_timestamp() - interval '45 seconds'`
    verify(p, g, actor, token, worker?.ready === true, input, revisions)
    for (const { player, limit } of players) {
      command(p, g, player, { action: 'join', id: g.id, version: g.version, limit }, true)
    }
    return { accepted: true, groups, maximum, approvalDigest: digest(input.approval) }
  })
  if (!result) throw expired()
}
