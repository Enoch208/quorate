import { display, pitch } from '@quorate/domain'
import { approveMandate, issueChallenge } from './mandate-signature.ts'
import { standingAgent } from './standing-config.ts'
import { advanceAuthority, migrateStanding, statement } from './standing-log.ts'
import type postgres from 'postgres'
import {
  dates, validateTerms, type WeeklyCommand, type WeeklyRule, type WeeklyTerms, type WeeklyView,
} from '../../lib/weekly.ts'
import { Problem, validId } from './booking.ts'
import { players, type Profile } from './config.ts'
import { decode, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'
import { checkLimit, defaults, localDay, mixedOverlap, preview, sourceOf } from './weekly-model.ts'

type Tx = postgres.TransactionSql

export async function migrateWeekly(tx: Tx) {
  await migrateStanding(tx)
  await tx`CREATE TABLE IF NOT EXISTS q_weekly_rules(
    pool text NOT NULL, actor text NOT NULL, revision integer NOT NULL CHECK(revision>0),
    operation text NOT NULL, data text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(pool, actor, revision))`
}

async function current(tx: Tx | DB, pool: string, actor: string): Promise<WeeklyRule | undefined> {
  const [row] = await tx`SELECT data FROM q_weekly_rules WHERE pool=${pool} AND actor=${actor}
    ORDER BY revision DESC LIMIT 1`
  return row ? JSON.parse(row.data) : undefined
}

export async function weeklyRevisions(tx: Tx | DB, pool: string): Promise<Map<string, number>> {
  const rows = await tx`SELECT actor, max(revision) AS version FROM q_weekly_rules WHERE pool=${pool} GROUP BY actor`
  return new Map(rows.map(row => [row.actor, row.version]))
}

export async function lock(tx: Tx, pool: string, actor: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`weekly/${pool}/${actor}`}, 0))`
  return current(tx, pool, actor)
}

export async function snapshots(tx: Tx | DB, pool: string) {
  const rows = await tx`SELECT data FROM q_games WHERE pool=${pool}`
  return rows.map(row => decode(row.data))
}

function onPhone(p: Profile, actor: string) {
  return Boolean(p.phoneOrigin && actor === 'P10')
}

function terms(value: WeeklyTerms | undefined) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 6 ||
    ![value.mode, value.from, value.to, value.monthly, value.limit, value.first].every(v => typeof v === 'string'))
    throw new Problem('Enter a complete weekly schedule.')
  const error = validateTerms(value)
  if (error) throw new Problem(error)
  return value
}

function validate(input: WeeklyCommand) {
  const { operation, data, version } = input
  if (input.action !== 'weekly' || Object.keys(input).length !== 4 ||
    !['save', 'pause', 'resume', 'skip', 'restore', 'revoke'].includes(operation) ||
    !Number.isSafeInteger(version) || version < 0 ||
    !data || typeof data !== 'object' || !(data.context === null || validId(data.context)) ||
    Object.keys(data).length !== Number('approval' in data) + (['save', 'skip', 'restore'].includes(operation) ? 2 : 1) ||
    (['skip', 'restore'].includes(operation) && (typeof data.date !== 'string' || !dates(data.date).length)))
    throw new Problem('Check the weekly schedule request.')
  if (operation === 'save') terms(data.terms)
}

export function phoneWeekly(data: unknown, invite: string): WeeklyCommand {
  if (!validId(invite) || !data || typeof data !== 'object' || Array.isArray(data))
    throw new Problem('Open the invitation to manage this schedule.')
  const input = data as WeeklyCommand
  validate(input)
  if (input.data.terms?.mode === 'auto' || 'approval' in input.data) throw new Problem('Approve each payment on your phone.')
  if (input.data.context !== invite) throw new Problem('Manage this schedule from its original invitation.')
  return input
}

function update(
  p: Profile, before: WeeklyRule | undefined, input: WeeklyCommand, g: RecordGame | undefined,
  now: number,
): WeeklyRule {
  const { data, operation, version } = input
  const receipt = { version: version + 1, recordedAt: new Date(now).toISOString() }
  if (!before || before.status === 'revoked') {
    if (operation !== 'save' || !g) throw new Problem('Open a game to start a new weekly schedule.')
    const source = sourceOf(g, p)
    const form = terms(data.terms)
    const first = Date.parse(form.first) - Date.parse(localDay(now, source.timeZone))
    if (first < 0 || first > 365 * 86_400_000) throw new Problem('Start the schedule within the next year.')
    return { ...source, ...form, ...receipt, status: 'active', skipped: [] }
  }
  if (operation === 'revoke') return { ...before, ...receipt, status: 'revoked' }
  if (before.payee !== p.nodes.V.key) throw new Problem('The venue wallet changed. Revoke the old schedule first.')
  const days = dates(before.first)
  const today = localDay(now, before.timeZone)
  if (days[5] < today) throw new Problem('This schedule has ended. Revoke it to create a new one.')
  const next = { ...before, ...receipt }
  if (operation === 'save') {
    const form = terms(data.terms)
    if (form.first !== before.first) throw new Problem('Revoke this schedule before changing its first date.')
    return { ...next, ...form }
  }
  if (operation === 'pause' && before.status === 'active') return { ...next, status: 'paused' }
  if (operation === 'resume' && before.status === 'paused') return { ...next, status: 'active' }
  const date = data.date
  if (date && days.includes(date) && date >= today) {
    if (operation === 'skip' && !before.skipped.includes(date)) return { ...next, skipped: [...before.skipped, date] }
    if (operation === 'restore' && before.skipped.includes(date))
      return { ...next, skipped: before.skipped.filter(d => d !== date) }
  }
  throw new Problem('This weekly action is unavailable. Refresh and check the dates.')
}

export async function changeWeekly(db: DB, p: Profile, actor: string, input: WeeklyCommand, invite?: string | null) {
  if (!players.includes(actor)) throw new Problem('Weekly schedules are personal to each player.')
  const phone = onPhone(p, actor)
  if (phone) phoneWeekly(input, invite ?? '')
  else validate(input)
  const context = input.data.context
  await db.begin(async tx => {
    const before = await lock(tx, p.pool, actor)
    if (phone && before && before.status !== 'revoked' && before.id !== context)
      throw new Problem('Manage this schedule from its original invitation.')
    if ((before?.version ?? 0) !== input.version) throw new Problem('Your schedule changed. Refresh before editing.')
    const games = await snapshots(tx, p.pool)
    const selected = games.find(g => g.id === context)
    if (context && (!selected || selected.slot.exactEight || selected.slot.total !== display(pitch))) throw new Problem('Use a current invitation from this group.')
    const now = Date.now()
    const result = update(p, before, input, selected, now)
    const enrolled = before?.mode === 'auto' && before.status !== 'revoked'
    if (enrolled && result.mode !== 'auto') throw new Problem('Revoke auto-join before changing to manual approval.')
    if (result.mode === 'auto') {
      const agent = standingAgent(p, actor)
      if (!agent?.approvalKey || phone || !result.resource || result.captain === actor || !result.payee ||
        !games.some(g => g.id === result.id && !g.slot.exactEight && g.slot.total === display(pitch) && g.slot.inventory && g.inventory))
        throw new Problem('Auto-join requires a dedicated, registered test wallet and a venue invitation.')
      result.mandate = approveMandate(agent, result, input, p.key, p.codes[actor], now)
      if (!await advanceAuthority(tx, agent, result))
        throw new Problem('This dedicated wallet already has a different registration or newer approval.')
    } else if ('approval' in input.data) throw new Problem('Check the weekly schedule request.')
    if (input.operation === 'skip' && before) {
      const week = preview(before, games, actor, context, now).weeks.find(w => w.date === input.data.date)
      if (week?.matches.some(m => m.joined)) throw new Problem('Leave your game first and wait for any holds to be released.')
    }
    await tx`INSERT INTO q_weekly_rules(pool,actor,revision,operation,data) VALUES
      (${p.pool},${actor},${result.version},${input.operation},${JSON.stringify(result)})`
  })
  return context
}

export async function weeklyView(
  db: DB, p: Profile, actor: string, games: RecordGame[], context: string | null, now = Date.now(),
): Promise<WeeklyView | undefined> {
  if (!players.includes(actor)) return
  const phone = onPhone(p, actor)
  const rule = await current(db, p.pool, actor)
  const g = games.find(game => game.id === context && game.pool === p.pool)
  if ((phone && !g) || g?.slot.exactEight || (g && g.slot.total !== display(pitch))) return
  const view: WeeklyView = { context, weeks: [], months: [], version: rule?.version ?? 0 }
  const agent = standingAgent(p, actor)
  if (agent && !phone) {
    view.agent = agent
    if (agent.approvalKey) view.challenge = issueChallenge(agent, view.version, p.key, now)
    view.statement = await statement(db, p.pool, actor, games)
    view.decisions = view.statement.decisions.slice(0, 24)
  }
  if (g && rule) view.joinVersion = rule.version
  if (phone) view.inviteOnly = true
  if (g) {
    view.source = sourceOf(g, p)
    view.defaults = defaults(g, view.source.timeZone, now)
  }
  if (!rule || rule.status === 'revoked') return { ...view, rule: phone && rule?.id !== context ? undefined : rule }
  const all = phone ? await snapshots(db, p.pool) : games.filter(game => game.pool === p.pool)
  const details = preview(rule, all, actor, context, now)
  if (!phone) return { ...view, ...details }
  if (rule.id !== context) return { ...view, otherInvite: true, block: details.block, ceiling: details.ceiling }
  const weeks = details.weeks.map(week => ({ ...week, matches: week.matches.filter(item => item.id === context) }))
  return { ...view, ...details, weeks }
}

export async function checkWeeklyJoin(tx: Tx, g: RecordGame, actor: string, limit?: string, weeklyVersion?: number) {
  const rule = await lock(tx, g.pool, actor)
  const games = await snapshots(tx, g.pool)
  if (mixedOverlap(g, games, actor)) throw new Problem('This game overlaps another commitment.')
  if (g.slot.total !== display(pitch)) return
  if (rule && rule.status !== 'revoked') {
    const reason = checkLimit(rule, g, games, actor, limit)
    if (reason) throw new Problem(reason)
  }
  if (weeklyVersion !== rule?.version)
    throw new Problem('Your weekly schedule changed. Refresh and review this game before joining.')
}
