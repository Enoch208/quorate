import { randomBytes } from 'node:crypto'
import type { WeeklyRule } from '../../lib/weekly.ts'
import type { Profile } from './config.ts'
import { canJoin } from './engine-model.ts'
import { canCollectInventory } from './inventory.ts'
import type { RecordGame } from './journal.ts'
import { verifyMandate } from './mandate-signature.ts'
import { standingAgent } from './standing-config.ts'
import type { Tx } from './standing-log.ts'
import type { DB } from './store.ts'
import { snapshots } from './weekly.ts'
import { match, preview } from './weekly-model.ts'

const day = 86_400_000
const autoWindow = 7_200_000
const event = (rule: WeeklyRule) => `weekly/${rule.version}`

function upcoming(p: Profile, g: RecordGame, actor: string, rule: WeeklyRule, now: number) {
  const auto = rule.mode === 'auto'
  const remaining = Date.parse(g.slot.deadline) - now
  if (remaining <= 0 || remaining > day + (auto ? autoWindow : 0) || g.pool !== p.pool ||
    g.engine.state !== 'open' || g.slot.exactEight || g.slot.reduction || !canJoin(g.engine, actor) ||
    !Object.hasOwn(p.codes, actor) || (p.phoneOrigin && actor === 'P10' && rule.id !== g.id) ||
    rule.status !== 'active' || rule.payee !== p.nodes.V.key) return
  const date = match(rule, g)
  if (!date || rule.skipped.includes(date)) return
  const pending = g.inventory?.status === 'pending'
  if (!pending && !canCollectInventory(g, now)) return
  const agent = standingAgent(p, actor)
  if (auto) {
    if (!agent?.approvalKey || !g.inventory || g.engine.combine || g.standing ||
      (!pending && remaining <= autoWindow) || !verifyMandate(agent, rule)) return
  } else if (agent) return
  const opens = auto && remaining > autoWindow ? new Date(Date.parse(g.slot.deadline) - autoWindow).toISOString() : null
  return { date, mode: rule.mode, pending, opens }
}

export async function weeklyNotices(tx: Tx, p: Profile, g: RecordGame, now: number) {
  const deadline = Date.parse(g.slot.deadline)
  if (g.engine.state !== 'open' || deadline <= now || deadline - now > day + autoWindow || g.slot.exactEight || g.slot.reduction) return
  const rows = await tx`SELECT r.actor,r.data FROM (
    SELECT DISTINCT ON (actor) actor,revision,data FROM q_weekly_rules WHERE pool=${p.pool}
    ORDER BY actor,revision DESC
  ) r WHERE NOT EXISTS (SELECT 1 FROM q_inbox i WHERE i.game=${g.id} AND i.actor=r.actor
    AND i.event='weekly/'||r.revision)`
  for (const { actor, data } of rows) {
    const rule: WeeklyRule = JSON.parse(data)
    if (!upcoming(p, g, actor, rule, now)) continue
    await tx`INSERT INTO q_inbox(id,game,actor,kind,event,expires_at)
      VALUES(${randomBytes(16).toString('hex')},${g.id},${actor},'weekly',${event(rule)},${new Date(deadline)})
      ON CONFLICT(game,actor,event) DO NOTHING`
  }
}

export async function weeklyPreviews(db: DB, p: Profile, actor: string, ids: Set<string>, now: number) {
  const [row] = await db`SELECT data FROM q_weekly_rules WHERE pool=${p.pool} AND actor=${actor}
    ORDER BY revision DESC LIMIT 1`
  if (!row) return
  const rule: WeeklyRule = JSON.parse(row.data)
  const games = await snapshots(db, p.pool)
  const items = games.flatMap(g => {
    if (!ids.has(g.id)) return []
    const weekly = upcoming(p, g, actor, rule, now)
    if (!weekly) return []
    const { ceiling } = preview(rule, games, actor, g.id, now)
    return ceiling ? [[g.id, { weekly, amount: ceiling, event: event(rule) }] as const] : []
  })
  return new Map(items)
}
