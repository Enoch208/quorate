import { randomBytes } from 'node:crypto'
import type postgres from 'postgres'
import type { Issue, SupportCase, SupportCommand, SupportView, Update } from '../../lib/support.ts'
import { Problem } from './booking.ts'
import { channelPlayers, type Profile } from './config.ts'
import { notifySupport } from './inbox.ts'
import { decode, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'
import { actions, evidence, type Payment, redact, stage } from './support-evidence.ts'
import { invalid, validate } from './support-input.ts'

export { phoneSupport } from './support-input.ts'

type Tx = postgres.TransactionSql
type Event = {
  reference: string
  revision: number
  game: string
  owner: string
  line: string
  issue: Issue
  decision: Update
  evidence: string
  recorded: Date
}

export async function migrateSupport(tx: Tx) {
  await tx`CREATE TABLE IF NOT EXISTS q_support_events(
    reference text NOT NULL, revision integer NOT NULL CHECK(revision > 0),
    game text NOT NULL REFERENCES q_games(id), owner text NOT NULL, author text NOT NULL,
    line text NOT NULL, issue text NOT NULL, decision text NOT NULL, evidence text NOT NULL,
    recorded timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(reference,revision))`
  await tx`CREATE UNIQUE INDEX IF NOT EXISTS q_support_one_case
    ON q_support_events(game,owner,line,issue) WHERE revision=1`
}

async function readPayments(db: DB | Tx, games: string[]) {
  return db<Payment[]>`SELECT game,leg,hash,payer,recipient,principal::text,observed FROM q_payments WHERE game IN ${db(games)}`
}

export async function changeSupport(db: DB, p: Profile, actor: string, input: SupportCommand) {
  validate(input)
  const { game, version, request } = input
  if (request.operation === 'open' ? !channelPlayers(p).includes(actor) : actor !== 'V') throw invalid()
  return db.begin(async tx => {
    const [row] = await tx`SELECT data FROM q_games WHERE id=${game} AND pool=${p.pool} FOR UPDATE`
    if (!row) throw invalid()
    const g = decode(row.data)
    if (g.pool !== p.pool || g.id !== game || g.version !== version)
      throw new Problem('Your receipt changed. Refresh and review the latest payment.')
    const [previous] = request.operation === 'open'
      ? await tx<Event[]>`SELECT * FROM q_support_events WHERE game=${game} AND owner=${actor} AND line=${request.line}
          AND issue=${request.issue} ORDER BY revision DESC LIMIT 1`
      : await tx<Event[]>`SELECT * FROM q_support_events WHERE game=${game} AND reference=${request.reference}
          ORDER BY revision DESC LIMIT 1`
    const owner = previous?.owner ?? actor
    const id = request.operation === 'open' ? request.line : previous?.line
    const leg = g.engine.legs.find(item => item.id === id && item.player === owner)
    if (!leg) throw invalid()
    const snapshot = evidence(g, leg, await readPayments(tx, [game]))
    let decision: Update
    if (request.operation === 'open') {
      if (previous && stage(previous.decision) !== 'Closed')
        throw new Problem('This issue is already open. Check your case for updates.')
      if (previous ? previous.reference !== request.appeal?.reference || previous.revision !== request.appeal?.revision
        : request.appeal) throw invalid()
      decision = previous ? 'appealed' : 'opened'
    } else {
      if (!previous || previous.revision !== request.revision ||
        !actions(previous.decision, previous.issue, snapshot).includes(request.reply))
        throw new Problem('Check the latest evidence before responding to this case.')
      decision = request.reply
    }
    const reference = previous?.reference ?? `Q-${randomBytes(8).toString('hex').toUpperCase()}`
    const issue = request.operation === 'open' ? request.issue : previous.issue
    await tx`INSERT INTO q_support_events(reference,revision,game,owner,author,line,issue,decision,evidence)
      VALUES(${reference},${(previous?.revision ?? 0) + 1},${game},${owner},${actor},${leg.id},${issue},
        ${decision},${JSON.stringify(snapshot)})`
    await notifySupport(tx, g, request.operation === 'open' ? 'V' : owner, reference, (previous?.revision ?? 0) + 1)
    return reference
  })
}

function project(g: RecordGame, events: Event[], payments: Payment[], venue: boolean): SupportCase | undefined {
  const last = events[events.length - 1]
  const leg = g.engine.legs.find(item => item.id === last.line && item.player === last.owner)
  if (!leg) return
  const live = evidence(g, leg, payments)
  const status = stage(last.decision)
  return {
    game: g.id, venue: g.slot.venue, version: g.version, reference: last.reference, issue: last.issue, status,
    nextReview: status === 'Closed' ? undefined : new Date(last.recorded.getTime() + 86_400_000).toISOString(),
    evidence: redact(live, venue),
    history: events.map(row => ({
      at: row.recorded.toISOString(), revision: row.revision, update: row.decision,
      evidence: redact(JSON.parse(row.evidence), venue),
    })),
    replies: venue ? actions(last.decision, last.issue, live) : [],
  }
}

export async function supportView(
  db: DB, p: Profile, actor: string, games: RecordGame[], id: string | null,
): Promise<SupportView | undefined> {
  const venue = actor === 'V'
  if (!venue && (!channelPlayers(p).includes(actor) || (actor === 'P10' && p.phoneOrigin && !id))) return
  const scope = games.filter(game => game.pool === p.pool && (!id || id === game.id) &&
    (venue || game.engine.legs.some(leg => leg.player === actor)))
  if (!scope.length) return
  const ids = scope.map(g => g.id)
  const events = await db<Event[]>`SELECT e.* FROM q_support_events e JOIN q_games g ON g.id=e.game
    WHERE g.pool=${p.pool} AND e.game IN ${db(ids)} AND (${venue} OR e.owner=${actor}) ORDER BY e.revision`
  if (!events.length && (!id || venue)) return
  const payments = await readPayments(db, ids)
  const records = new Map<string, Event[]>()
  for (const event of events) {
    const history = records.get(event.reference) ?? []
    history.push(event)
    records.set(event.reference, history)
  }
  const cases: SupportCase[] = []
  for (const history of records.values()) {
    const g = scope.find(game => game.id === history[0].game)
    if (!g) continue
    const entry = project(g, history, payments, venue)
    if (entry) cases.push(entry)
  }
  cases.sort((a, b) => b.history[b.history.length - 1].at.localeCompare(a.history[a.history.length - 1].at))
  const current = !venue && id && scope.find(g => g.id === id)
  const receipt = current ? {
    game: current.id, version: current.version,
    lines: current.engine.legs.filter(leg => leg.player === actor).map(leg => evidence(current, leg, payments)),
  } : undefined
  return { venue, current: id, receipt, cases }
}
