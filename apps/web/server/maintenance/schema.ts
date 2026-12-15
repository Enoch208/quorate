import type postgres from 'postgres'
import { migrateSpare } from './spare-gate.ts'
import { display, football } from '@quorate/domain'
import { Problem } from '../payments/booking.ts'
import { digest, players } from '../payments/config.ts'
import { apply } from '../payments/engine.ts'
import { eligible } from '../payments/engine-model.ts'
import { encode, type RecordGame } from '../payments/journal.ts'

export type Tx = postgres.TransactionSql
export type Lease = { run: string; game: string; token: string }

export async function migrateMaintenance(tx: Tx) {
  await tx`CREATE TABLE IF NOT EXISTS q_demo_pools(
    pool text PRIMARY KEY, authority text NOT NULL, revision integer NOT NULL, grant_hash text NOT NULL,
    expires timestamptz NOT NULL, stopped boolean NOT NULL DEFAULT false, rotated timestamptz, checked timestamptz)`
  await migrateSpare(tx)
  await tx`CREATE TABLE IF NOT EXISTS q_demo_bindings(
    identity text PRIMARY KEY, pool text REFERENCES q_demo_pools(pool))`
  await tx`CREATE TABLE IF NOT EXISTS q_demo_runs(
    run text PRIMARY KEY, pool text NOT NULL REFERENCES q_demo_pools(pool), request text NOT NULL,
    game text NOT NULL UNIQUE, token text NOT NULL, fixture text NOT NULL, scenario text NOT NULL,
    grant_hash text NOT NULL, manifest text NOT NULL, started timestamptz NOT NULL, until_at timestamptz NOT NULL,
    state text NOT NULL CHECK(state IN ('quoted','active','sealed','retired','abandoned','quarantined')),
    sealed_at timestamptz, receipt text, source_digest text, budget_day date, principal bigint,
    lease text, lease_until timestamptz, reason text, UNIQUE(pool,request))`
  await tx`CREATE UNIQUE INDEX IF NOT EXISTS q_demo_one_live_run ON q_demo_runs(pool)
    WHERE state NOT IN ('retired','abandoned')`
  await tx`CREATE TABLE IF NOT EXISTS q_demo_credits(
    run text REFERENCES q_demo_runs(run), actor text NOT NULL, destination text NOT NULL,
    amount bigint NOT NULL CHECK(amount>0 AND amount<=900000000), hash text UNIQUE NOT NULL,
    attempt text NOT NULL, status text NOT NULL CHECK(status IN ('planned','sending','settling','verified','blocked')),
    created timestamptz NOT NULL DEFAULT clock_timestamp(), verified timestamptz, proof text,
    PRIMARY KEY(run,destination), UNIQUE(run,actor))`
  await tx`CREATE TABLE IF NOT EXISTS q_demo_journal(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, run text REFERENCES q_demo_runs(run),
    recorded timestamptz NOT NULL DEFAULT clock_timestamp(), event text NOT NULL, detail text NOT NULL)`
}

export const lockPool = (tx: Tx, pool: string) =>
  tx`SELECT pg_advisory_xact_lock(hashtextextended(${`demo/${pool}`}, 0))`
export const fixture = (g: RecordGame) => digest(encode([g.pool, g.id, g.owner, g.slot]))
export const log = (tx: Tx, run: string, event: string, detail = '') =>
  tx`INSERT INTO q_demo_journal(run,event,detail) VALUES(${run},${event},${detail})`

export async function protectPublish(tx: Tx, g: RecordGame, lease?: Lease) {
  await lockPool(tx, g.pool)
  const [pool] = await tx`SELECT pool FROM q_demo_pools WHERE pool=${g.pool}`
  if (!pool && !lease) return
  if (!pool || !lease || lease.game !== g.id || !g.inventory?.practice || g.owner !== 'P01' ||
    g.inventory.status !== 'pending' || g.engine.state !== 'open' || g.engine.legs.length || g.attempts.length)
    throw new Problem('This test pool needs a separate operator lease.')
  const [bound] = await tx`UPDATE q_demo_runs r SET state='active' FROM q_demo_pools p
    WHERE p.pool=${g.pool} AND p.pool=r.pool AND NOT p.stopped AND p.expires>clock_timestamp()
    AND p.grant_hash=r.grant_hash AND r.run=${lease.run} AND r.game=${g.id} AND r.token=${digest(lease.token)}
    AND r.fixture=${fixture(g)} AND r.state='quoted' AND r.until_at>clock_timestamp() RETURNING r.run`
  if (!bound) throw new Problem('The test pool lease has changed or expired.')
  await log(tx, lease.run, 'published', g.id)
}

export async function protectChange(tx: Tx, g: RecordGame, event: string, actor: string, limit?: string) {
  const [r] = await tx`SELECT r.state,r.scenario,p.stopped,p.expires<=clock_timestamp() AS expired,r.fixture FROM q_demo_pools p
    LEFT JOIN q_demo_runs r ON r.pool=p.pool AND r.game=${g.id} WHERE p.pool=${g.pool}`
  if (!r) return true
  if (r.state !== 'active' || r.fixture !== fixture(g)) {
    if (event === 'reserve') return false
    throw new Problem('This test run is fenced. Open its historical receipt.')
  }
  const cutoff = Math.min(Date.parse(g.slot.deadline), Date.parse(g.inventory?.expiresAt ?? '') - 180000)
  const open = g.engine.state === 'open'
  const paused = r.stopped || r.expired || (open && Date.now() >= cutoff)
  if (paused && open && event === 'reserve' && (!g.lease || g.lease.until <= Date.now())) apply(g.engine,{ type: 'cancel' })
  if (paused && ['grant','join','practiceLineup','close','acceptReplacement'].includes(event))
    throw new Problem('New holds are paused for this test pool.')
  const growth = r.scenario === 'B' || r.scenario === 'C'
  const seats = growth ? 8 : r.scenario === 'A0' ? 9 : 10
  const index = players.indexOf(actor)
  if (event.startsWith('combine-') || event.endsWith('Replacement') || (event === 'practiceLineup' && growth) ||
    (event === 'close' && eligible(g.engine).length !== seats) ||
    (event === 'join' && (index < 0 || (open ? index >= seats : !growth || index < 8) ||
      g.engine.legs.some(leg => leg.player === actor) ||
      limit !== display(football[index < (growth ? 8 : 7) ? 2 : 0].share))))
    throw new Problem('Use the approved roster and limits for this isolated test run.')
  return true
}
