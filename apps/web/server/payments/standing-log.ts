import type postgres from 'postgres'
import { display } from '@quorate/domain'
import type { MandateAgent, WeeklyRule, WeeklyStatement } from '../../lib/weekly.ts'
import { projection } from './engine.ts'
import type { RecordGame } from './journal.ts'
import type { DB } from './store.ts'

export type Tx = postgres.TransactionSql
export type Enrollment = { actor: string; date: string; revision: number; digest: string; limit: string }

export async function migrateStanding(tx: Tx) {
  await tx`CREATE TABLE IF NOT EXISTS q_standing_authority(
    wallet text PRIMARY KEY, pool text NOT NULL, actor text NOT NULL, approval_key text NOT NULL,
    revision integer NOT NULL CHECK(revision>0), digest text NOT NULL, UNIQUE(pool,actor))`
  await tx`CREATE TABLE IF NOT EXISTS q_standing_occurrences(
    pool text NOT NULL, actor text NOT NULL, day text NOT NULL, game text NOT NULL UNIQUE REFERENCES q_games(id),
    revision integer NOT NULL, digest text NOT NULL, amount bigint NOT NULL CHECK(amount>0),
    PRIMARY KEY(pool,actor,day))`
  await tx`CREATE TABLE IF NOT EXISTS q_standing_dispatches(
    hash text PRIMARY KEY, game text NOT NULL REFERENCES q_standing_occurrences(game), leg text NOT NULL,
    payload text NOT NULL, signature text NOT NULL, issued timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(game,leg))`
  await tx`ALTER TABLE q_standing_dispatches ADD COLUMN IF NOT EXISTS dispatched_at timestamptz`
  await tx`CREATE TABLE IF NOT EXISTS q_standing_history(
    game text NOT NULL REFERENCES q_games(id), actor text NOT NULL, day text NOT NULL, revision integer NOT NULL,
    reason text NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(game,actor,revision,reason))`
}

// Both registries must lock the wallet key before checking each other.
// Callers use READ COMMITTED and retain the locks until commit.
export async function lockWalletUse(tx: Tx, wallet: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`wallet-use/${wallet}`},0))`
}

export async function availableForRegistration(db: DB, wallet: string) {
  const [bound] = await db`SELECT 1 FROM q_demo_bindings WHERE identity=${wallet}
    UNION ALL SELECT 1 FROM q_standing_authority WHERE wallet=${wallet} LIMIT 1`
  return !bound
}

// Each dedicated wallet has one spending history, even if another operator
// configuration points at the same node. Revocation keeps the pin and budget.
export async function advanceAuthority(tx: Tx, agent: MandateAgent, rule: WeeklyRule) {
  if (!agent.approvalKey || !rule.mandate) return false
  await lockWalletUse(tx, agent.wallet)
  const [demo] = await tx`SELECT 1 FROM q_demo_bindings WHERE identity=${agent.wallet}`
  if (demo) {
    // An older, conflicting registration can still be paused or revoked.
    if (rule.status === 'active') return false
    const [prior] = await tx`SELECT 1 FROM q_standing_authority WHERE wallet=${agent.wallet}`
    if (!prior) return false
  }
  const rows = await tx`INSERT INTO q_standing_authority(wallet,pool,actor,approval_key,revision,digest)
    VALUES(${agent.wallet},${agent.pool},${agent.actor},${agent.approvalKey},${rule.version},${rule.mandate.digest})
    ON CONFLICT(wallet) DO UPDATE SET revision=excluded.revision,digest=excluded.digest
    WHERE q_standing_authority.pool=excluded.pool AND q_standing_authority.actor=excluded.actor
      AND q_standing_authority.approval_key=excluded.approval_key
      AND q_standing_authority.revision<excluded.revision RETURNING wallet`
  return rows.length === 1
}

export async function activeAuthority(tx: Tx, agent: MandateAgent | undefined, rule: WeeklyRule) {
  if (!agent?.approvalKey || !rule.mandate) return false
  const rows = await tx`SELECT wallet FROM q_standing_authority
    WHERE wallet=${agent.wallet} AND pool=${agent.pool} AND actor=${agent.actor}
      AND approval_key=${agent.approvalKey} AND revision=${rule.version} AND digest=${rule.mandate.digest}
      AND NOT EXISTS(SELECT 1 FROM q_demo_bindings WHERE identity=${agent.wallet}) FOR SHARE`
  return rows.length === 1
}

export async function decision(tx: Tx, g: RecordGame, owner: Pick<Enrollment, 'actor' | 'revision' | 'date'>, reason: string) {
  await tx`INSERT INTO q_standing_history(game,actor,day,revision,reason)
    VALUES(${g.id},${owner.actor},${owner.date},${owner.revision},${reason}) ON CONFLICT DO NOTHING`
}

export async function history(db: DB, pool: string, actor: string) {
  const rows = await db`SELECT h.game,h.day,h.recorded,h.reason FROM q_standing_history h
    JOIN q_games g ON g.id=h.game WHERE g.pool=${pool} AND h.actor=${actor}
    ORDER BY h.recorded DESC, h.game, h.reason`
  return rows.map(r => ({ game: r.game as string, date: r.day as string, at: r.recorded.toISOString(), reason: r.reason as string }))
}

export async function statement(db: DB, pool: string, actor: string, games: RecordGame[]): Promise<WeeklyStatement> {
  const rows = await db`SELECT data FROM q_weekly_rules WHERE pool=${pool} AND actor=${actor} ORDER BY revision`
  const versions: WeeklyRule[] = rows.map(row => JSON.parse(row.data)).filter(rule => rule.mandate)
  const occurrences: WeeklyStatement['occurrences'] = []
  for (const g of games) {
    if (g.pool !== pool || g.standing?.actor !== actor) continue
    const { held, paid, released, owed, received } = projection(g.engine, actor)
    const outstanding = g.engine.legs.reduce((sum, leg) =>
      leg.kind === 'hold' && leg.player === actor && ['new', 'pending', 'unknown'].includes(leg.status)
        ? sum + leg.amount : sum, 0n)
    occurrences.push({
      game: g.id, date: g.standing.date, version: g.standing.revision, limit: g.standing.limit,
      held: display(held), paid: display(paid), released: display(released), outstanding: display(outstanding),
      owed: display(owed), received: display(received),
    })
  }
  occurrences.sort((a, b) => a.date.localeCompare(b.date))
  return { occurrences, versions, decisions: await history(db, pool, actor) }
}
