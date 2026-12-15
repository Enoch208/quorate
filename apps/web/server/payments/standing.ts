import { display, football, pitch } from '@quorate/domain'
import { dates, maximum, money, type WeeklyRule } from '../../lib/weekly.ts'
import { command, Problem, render } from './booking.ts'
import type { Profile } from './config.ts'
import { apply } from './engine.ts'
import { canCollectInventory } from './inventory.ts'
import type { RecordGame } from './journal.ts'
import { verifyMandate } from './mandate-signature.ts'
import { standingAgent } from './standing-config.ts'
import { activeAuthority, decision, type Tx } from './standing-log.ts'
import { lock, snapshots } from './weekly.ts'
import { checkLimit, exposure, interval, localDay, match } from './weekly-model.ts'

function matches(p: Profile, g: RecordGame, rule: WeeklyRule, actor: string) {
  const agent = standingAgent(p, actor)
  return agent && rule.mode === 'auto' && rule.status === 'active' && rule.payee === p.nodes.V.key &&
    verifyMandate(agent, rule) && g.pool === p.pool && !g.slot.reduction && g.slot.total === display(pitch) &&
    g.inventory && g.slot.inventory && !g.engine.combine && !g.engine.replacement && !g.engine.expired &&
    g.inventory.resource === rule.resource && g.inventory.timeZone === rule.timeZone &&
    g.inventory.practice === rule.practice && g.inventory.endsAt === g.slot.inventory.endsAt &&
    match(rule, g)
}

export async function online(tx: Tx, pool: string) {
  const [worker] = await tx`SELECT ready FROM q_workers WHERE pool=${pool}
    AND heartbeat > clock_timestamp() - interval '45 seconds'`
  return worker?.ready === true
}

export async function currentApproval(tx: Tx, p: Profile, g: RecordGame) {
  const entry = g.standing
  if (!entry || p.standing?.actor !== entry.actor) return
  const rule = await lock(tx, p.pool, entry.actor)
  if (rule && rule.version === entry.revision && rule.mandate?.digest === entry.digest &&
    !rule.skipped.includes(entry.date) && matches(p, g, rule, entry.actor) === entry.date &&
    await activeAuthority(tx, standingAgent(p, entry.actor), rule)) return rule
}

export async function protectClose(tx: Tx, p: Profile, g: RecordGame) {
  if (!g.standing || !g.engine.players.some(player => player.id === g.standing?.actor && player.active)) return
  if (!await currentApproval(tx, p, g)) throw new Problem('A weekly approval changed. Wait for the holds to release and refresh.')
}

export function permitted(
  rule: WeeklyRule, g: RecordGame, actor: string, others: RecordGame[], limit: string,
) {
  if (checkLimit(rule, g, others, actor, limit)) return false
  let used = 0n
  const days = dates(rule.first)
  const { start, end } = interval(g)
  for (const other of others) {
    const { reserved, paid, joined } = exposure(other, actor)
    const slot = interval(other)
    if (joined && slot.start < end && slot.end > start) return false
    if (days.includes(localDay(other.slot.startsAt, rule.timeZone))) used += reserved + paid
  }
  return used + money(limit) <= money(maximum(rule, rule.skipped))
}

export async function schedule(tx: Tx, p: Profile, g: RecordGame, now: number) {
  if (g.engine.state !== 'open' || (g.lease && g.lease.until > now)) return
  if (g.standing) {
    const { actor } = g.standing
    if (g.engine.players.some(player => player.id === actor && player.active) && !await currentApproval(tx, p, g)) {
      apply(g.engine, { type: 'leave', player: actor })
      await decision(tx, g, g.standing, 'Approval changed. Any uncommitted holds are being released.')
    }
    return
  }
  if (!p.standing?.approvalKey || !g.inventory || g.inventory.status !== 'leased' ||
    !canCollectInventory(g, now) || Date.parse(g.slot.deadline) - now >= 7200000) return
  const { actor } = p.standing
  const rule = await lock(tx, p.pool, actor)
  if (!rule?.mandate || rule.mode !== 'auto') return
  const date = match(rule, g)
  if (!date) return
  const entry = { actor, date, revision: rule.version }
  const skip = (reason: string) => decision(tx, g, entry, reason)
  if (rule.status !== 'active' || rule.skipped.includes(date)) return skip('No payment. This date is paused or skipped.')
  if (matches(p, g, rule, actor) !== date || !await activeAuthority(tx, standingAgent(p, actor), rule))
    return skip('Approval or venue changed. Review your weekly plan.')
  if (Date.parse(g.slot.deadline) <= now) return skip('Joining closed before a hold could be requested.')
  if (!await online(tx, g.pool)) return skip('Waiting for an online payment worker.')
  if (!render(g, actor, now, true).canJoin) return skip('There is no available place for this wallet.')
  const games = await snapshots(tx, g.pool)
  const others = games.filter(other => other.id !== g.id)
  const competing = others.some(other => other.engine.state === 'open' && other.inventory?.status === 'leased' &&
    Date.parse(other.slot.deadline) > now && matches(p, other, rule, actor) === date)
  if (competing) return skip('Two games match this date. Check the invitations before joining.')
  const tier = football.findLast(rate => permitted(rule, g, actor, others, display(rate.share)))
  if (!tier) return skip('No hold. Check your remaining budget and overlapping games.')
  const limit = display(tier.share)
  const rows = await tx`INSERT INTO q_standing_occurrences(pool,actor,day,game,revision,digest,amount)
    VALUES(${p.pool},${actor},${date},${g.id},${rule.version},${rule.mandate.digest},${String(tier.share)})
    ON CONFLICT DO NOTHING RETURNING game`
  if (!rows.length) return skip('Your wallet already used this date.')
  command(p, g, actor, { action: 'join', id: g.id, version: g.version, limit, weeklyVersion: rule.version }, true)
  g.standing = { ...entry, digest: rule.mandate.digest, limit }
  await decision(tx, g, entry, `Requested a hold of up to ${limit} test CKB. See the receipt for its status.`)
}
