import { randomBytes } from 'node:crypto'
import { display } from '@quorate/domain'
import type postgres from 'postgres'
import type { InboxCommand, InboxMessage, InboxView } from '../../lib/inbox.ts'
import { Problem, validId } from './booking.ts'
import type { Profile } from './config.ts'
import { activeEvents, durableEvents, type Event, threshold } from './inbox-events.ts'
import { decode, latest, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'
import { weeklyPreviews } from './weekly-notices.ts'

type Tx = postgres.TransactionSql
const unavailable = () => new Problem('Refresh the invitation to check your inbox.')

export async function migrateInbox(tx: Tx) {
  await tx`CREATE TABLE IF NOT EXISTS q_inbox_subscriptions(
    game text REFERENCES q_games(id), actor text NOT NULL, PRIMARY KEY(game,actor))`
  await tx`CREATE TABLE IF NOT EXISTS q_inbox(
    id text PRIMARY KEY, game text NOT NULL REFERENCES q_games(id), actor text NOT NULL, kind text NOT NULL,
    event text NOT NULL, amount bigint CHECK(amount>0), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz, ended_at timestamptz, read_at timestamptz, dismissed_at timestamptz,
    resolved_at timestamptz, reminded_at timestamptz, UNIQUE(game,actor,event))`
  await tx`CREATE INDEX IF NOT EXISTS q_inbox_visible ON q_inbox(actor,game,created_at DESC)
    WHERE dismissed_at IS NULL AND ended_at IS NULL`
}

async function deliver(tx: Tx, g: RecordGame, event: Event) {
  const { key, actor, kind, leg, amount, expires } = event
  if (kind === 'received') {
    const current = g.engine.legs.find(item => item.id === leg)
    const hash = current && latest(g, current)?.hash
    if (!hash || !amount || !leg) return
    const [receipt] = await tx`SELECT hash FROM q_payments WHERE game=${g.id} AND hash=${hash} AND leg=${leg}
      AND payer='V' AND recipient=${actor} AND principal=${String(amount)}`
    if (!receipt) return
    await tx`UPDATE q_inbox SET resolved_at=clock_timestamp(), read_at=COALESCE(read_at,clock_timestamp())
      WHERE game=${g.id} AND actor=${actor} AND event=${`owed/${leg}`} AND resolved_at IS NULL`
  }
  await tx`INSERT INTO q_inbox(id,game,actor,kind,event,amount,expires_at)
    VALUES (${randomBytes(16).toString('hex')},${g.id},${actor},${kind},${key},
      ${amount ? String(amount) : null},${expires ? new Date(expires) : null})
    ON CONFLICT(game,actor,event) DO UPDATE SET ended_at=NULL,expires_at=EXCLUDED.expires_at
      WHERE q_inbox.ended_at IS NOT NULL AND q_inbox.dismissed_at IS NULL
      AND q_inbox.kind IN ('calendar','merge','mixed','reconnect')`
}

export async function notifySupport(tx: Tx, g: RecordGame, actor: string, reference: string, revision: number) {
  await deliver(tx, g, {
    actor, key: `case/${reference}/${revision}`, kind: actor === 'V' ? 'caseOpened' : 'caseUpdated',
  })
}

export async function publishInbox(tx: Tx, g: RecordGame) {
  for (const event of activeEvents(g, Date.now())) await deliver(tx, g, event)
}

async function priceAlerts(tx: Tx, g: RecordGame, now: number) {
  const next = threshold(g, now)
  if (!next) return
  const key = `threshold/${next.size}`
  const rows = await tx`SELECT actor FROM q_inbox_subscriptions WHERE game=${g.id}`
  for (const { actor } of rows) await deliver(tx, g, {
    actor, kind: 'threshold', key, amount: next.share, expires: Date.parse(g.slot.deadline),
  })
  return key
}

export async function syncInbox(tx: Tx, before: RecordGame, g: RecordGame) {
  const now = Date.now()
  for (const event of durableEvents(before, g)) await deliver(tx, g, event)
  const current = activeEvents(g, now)
  const previous = activeEvents(before, now)
  const keys = current.map(e => `${e.actor}/${e.key}`)
  const next = await priceAlerts(tx, g, now)
  if (next) keys.push(next)
  if (previous.length || before.engine.state === 'open')
    await tx`UPDATE q_inbox SET ended_at=clock_timestamp() WHERE game=${g.id} AND (expires_at IS NOT NULL OR kind='decision')
      AND ended_at IS NULL AND kind<>'weekly' AND (CASE WHEN kind='threshold' THEN event ELSE actor||'/'||event END)
        <> ALL(${tx.array(keys)}::text[])`
  for (const event of current) {
    if (!previous.some(e => e.actor === event.actor && e.key === event.key)) await deliver(tx, g, event)
  }
  if (current.some(item => item.kind === 'wallet')) {
    await tx`UPDATE q_inbox SET reminded_at=clock_timestamp(), read_at=NULL
      WHERE game=${g.id} AND kind='wallet' AND ended_at IS NULL AND reminded_at IS NULL AND dismissed_at IS NULL
      AND created_at < clock_timestamp()-interval '1 minute'
      AND expires_at BETWEEN clock_timestamp() AND clock_timestamp()+interval '1 minute'`
  }
}

export function inboxCommand(data: unknown, game?: string): InboxCommand {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 4) throw unavailable()
  const input = data as InboxCommand
  if (input.action !== 'inbox' || (game && input.game !== game) || (input.game !== null && !validId(input.game)))
    throw unavailable()
  const { operation, message } = input
  if (operation === 'read' || operation === 'dismiss') {
    if (typeof message !== 'string' || !/^[a-f0-9]{32}$/.test(message)) throw unavailable()
  } else if (!input.game || message !== null || (operation !== 'subscribe' && operation !== 'unsubscribe')) throw unavailable()
  return input
}

function checkScope(p: Profile, actor: string, id: string | null) {
  if (!Object.hasOwn(p.codes, actor) || (id !== null && !validId(id)) || (p.phoneOrigin && actor === 'P10' && !id))
    throw unavailable()
}

function canSubscribe(g: RecordGame, actor: string) {
  return actor !== 'V' && actor !== 'P11' && g.engine.state === 'open' && Date.now() < Date.parse(g.slot.deadline)
}

export async function changeInbox(db: DB, p: Profile, actor: string, id: string | null, input: InboxCommand) {
  checkScope(p, actor, id)
  const { operation, message, game } = inboxCommand(input, id ?? undefined)
  await db.begin(async tx => {
    if (message) {
      const [updated] = await tx`UPDATE q_inbox i SET read_at=COALESCE(read_at,clock_timestamp()),
        dismissed_at=CASE WHEN ${operation === 'dismiss'} THEN COALESCE(dismissed_at,clock_timestamp()) ELSE dismissed_at END
        FROM q_games g WHERE i.game=g.id AND g.pool=${p.pool} AND i.actor=${actor} AND i.id=${message}
        AND (${game}::text IS NULL OR i.game=${game}) RETURNING i.id`
      if (!updated) throw unavailable()
      return
    }
    const [row] = await tx`SELECT data FROM q_games WHERE pool=${p.pool} AND id=${game} FOR UPDATE`
    if (!row) throw unavailable()
    const g = decode(row.data)
    if (!canSubscribe(g, actor)) throw unavailable()
    if (operation === 'subscribe') {
      await tx`INSERT INTO q_inbox_subscriptions VALUES(${game},${actor}) ON CONFLICT DO NOTHING`
      await priceAlerts(tx, g, Date.now())
    } else {
      await tx`DELETE FROM q_inbox_subscriptions WHERE game=${game} AND actor=${actor}`
      await tx`UPDATE q_inbox SET ended_at=clock_timestamp() WHERE game=${game} AND actor=${actor}
        AND kind='threshold' AND ended_at IS NULL`
    }
  })
  return game
}

export async function inboxView(db: DB, p: Profile, actor: string, id: string | null): Promise<InboxView> {
  checkScope(p, actor, id)
  let subscribed: boolean | null = null
  if (id) {
    const [game] = await db`SELECT data, EXISTS (SELECT 1 FROM q_inbox_subscriptions
      WHERE game=${id} AND actor=${actor}) AS opted FROM q_games WHERE id=${id} AND pool=${p.pool}`
    if (!game) throw unavailable()
    if (canSubscribe(decode(game.data), actor)) subscribed = game.opted
  }
  const rows = await db`SELECT i.*,g.data::jsonb->'slot' AS slot,
    CASE WHEN i.kind='threshold' THEN g.data END AS status FROM q_inbox i JOIN q_games g ON g.id=i.game
    WHERE g.pool=${p.pool} AND i.actor=${actor} AND (${id}::text IS NULL OR i.game=${id})
      AND i.dismissed_at IS NULL AND i.ended_at IS NULL AND (i.expires_at IS NULL OR i.expires_at>clock_timestamp())
    ORDER BY COALESCE(i.reminded_at,i.created_at) DESC,i.id`
  const ids = new Set<string>(rows.filter(row => row.kind === 'weekly').map(row => row.game))
  const plans = ids.size ? await weeklyPreviews(db, p, actor, ids, Date.now()) : undefined
  const messages: InboxMessage[] = []
  for (const row of rows) {
    if (row.kind === 'threshold' && threshold(decode(row.status), Date.now())?.share !== BigInt(row.amount)) continue
    const plan = row.kind === 'weekly' ? plans?.get(row.game) : undefined
    if (row.kind === 'weekly' && (!plan || plan.event !== row.event)) continue
    const { startsAt, venue, inventory } = row.slot
    messages.push({
      id: row.id, kind: row.kind, game: row.game, venue, startsAt,
      timeZone: inventory?.timeZone ?? 'Europe/London', practice: inventory?.practice ?? true,
      at: (row.reminded_at ?? row.created_at).toISOString(), expires: row.expires_at?.toISOString() ?? null,
      amount: plan?.amount ?? (row.amount ? display(BigInt(row.amount)) : null), read: !!row.read_at,
      weekly: plan?.weekly,
      resolved: !!row.resolved_at, reminder: !!row.reminded_at,
    })
  }
  return { game: id, subscribed, messages }
}
