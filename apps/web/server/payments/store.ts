import { migrateAdmissions } from './admission.ts'
import { type Lease, migrateMaintenance, protectChange, protectPublish } from '../maintenance/schema.ts'
import { Problem } from './booking.ts'
import { migrateInbox, publishInbox, syncInbox } from './inbox.ts'
import { migrateSupport } from './support.ts'
import { checkWeeklyJoin, migrateWeekly } from './weekly.ts'
import postgres from 'postgres'
import { digest, type Profile } from './config.ts'
import { migrateInventory, persistInventory } from './inventory.ts'
import { decode, encode, latest, type RecordGame, transfer } from './journal.ts'
import { advanceGuide } from './guide.ts'
import { protectJudgePublish } from './judge.ts'
import { assertCurrentOffer, migrateOffers } from './offers.ts'
import type { FiberPort } from './port.ts'
import { weeklyNotices } from './weekly-notices.ts'
import { schedule } from './standing.ts'
import { managed, recordDenial, recordTrigger, sendStanding } from './standing-send.ts'
import { dispatch, finish, reserve } from './work.ts'

export function connect(database: string) {
  return postgres(database, { max: 4, connect_timeout: 5, idle_timeout: 20, onnotice: () => undefined })
}
export type DB = ReturnType<typeof connect>

export async function migrate(db: DB) {
  await db.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(188272901)`
    await tx`CREATE TABLE IF NOT EXISTS q_games(
      id text PRIMARY KEY, pool text NOT NULL, slot text NOT NULL UNIQUE, data text NOT NULL,
      revision bigint NOT NULL DEFAULT 0, changed timestamptz NOT NULL DEFAULT now())`
    await tx`CREATE TABLE IF NOT EXISTS q_journal(
      game text REFERENCES q_games(id), revision bigint, command text NOT NULL, actor text NOT NULL,
      recorded timestamptz NOT NULL DEFAULT now(), changes text NOT NULL, PRIMARY KEY(game,revision))`
    await tx`CREATE TABLE IF NOT EXISTS q_payments(
      hash text PRIMARY KEY, game text NOT NULL REFERENCES q_games(id), leg text NOT NULL,
      payer text NOT NULL, recipient text NOT NULL, principal bigint NOT NULL CHECK(principal>0),
      observed timestamptz NOT NULL, UNIQUE(game,leg), CHECK(payer <> recipient))`
    await tx`CREATE OR REPLACE VIEW q_postings AS
      SELECT hash,game,leg,payer account,-principal amount FROM q_payments
      UNION ALL SELECT hash,game,leg,recipient account,principal amount FROM q_payments`
    await tx`CREATE TABLE IF NOT EXISTS q_workers(
      pool text PRIMARY KEY, heartbeat timestamptz NOT NULL, ready boolean NOT NULL)`
    await tx`CREATE TABLE IF NOT EXISTS q_probes(
      pool text PRIMARY KEY, data text NOT NULL, passed boolean NOT NULL DEFAULT false)`
    await migrateInventory(tx)
    await migrateOffers(tx)
    await migrateWeekly(tx)
    await migrateAdmissions(tx)
    await migrateSupport(tx)
    await migrateMaintenance(tx)
    await migrateInbox(tx)
  })
}

export function slotKey(p: Profile) {
  if (!p.slot) throw new Error('A slot is required to publish a game.')
  return digest(encode(p.inventory
    ? [p.inventory.practice, p.inventory.resource.toLowerCase(), p.slot.startsAt]
    : [p.slot.venue, p.slot.startsAt]))
}
export async function publish(db: DB, g: RecordGame, p: Profile, offer?: string, lease?: Lease) {
  return db.begin(async tx => {
    if (p.judge) await protectJudgePublish(tx, p, g)
    if (p.operatorDesk) {
      if (!offer || g.inventory?.practice !== false || g.owner !== 'P01') return false
      await assertCurrentOffer(tx, p.pool, offer)
    }
    const rows = await tx`INSERT INTO q_games(id,pool,slot,data) VALUES
      (${g.id},${g.pool},${slotKey(p)},${encode(g)}) ON CONFLICT(slot) DO NOTHING RETURNING id`
    if (!rows.length) return false
    await protectPublish(tx, g, lease)
    await tx`INSERT INTO q_journal (game,revision,command,actor,changes)
      VALUES (${g.id},0,'create',${g.owner},${encode({ ...g.slot, offer })})`
    await publishInbox(tx, g)
    return true
  })
}

export function revise<T>(
  db: DB,
  pool: string,
  id: string,
  actor: string,
  event: string,
  change: (g: RecordGame, tx: postgres.TransactionSql) => T | Promise<T>,
  limit?: string,
  weeklyVersion?: number,
  serial = false,
) {
  return db.begin(serial ? 'isolation level serializable' : '', async tx => {
    const [row] = await tx`SELECT data FROM q_games WHERE id=${id} AND pool=${pool} FOR UPDATE`
    if (!row) return null
    const g = decode(row.data)
    const holder = event === 'requestReplacement' ? actor : g.engine.replacement?.owner
    const changingSeat = ['requestReplacement', 'acceptReplacement', 'confirm'].includes(event)
    const [entry] = holder && (changingSeat || event === 'reserve' || event === 'reject')
      ? await tx`SELECT seat FROM q_admissions WHERE game=${id} AND player=${holder} LIMIT 1` : []
    if (entry && changingSeat)
      throw new Problem('This player already checked in. Keep the original place and decline any pending replacement.')
    if (event === 'join' || event === 'acceptReplacement') await checkWeeklyJoin(tx, g, actor, limit, weeklyVersion)
    const before = encode(g.engine)
    const oldInventory = encode(g.inventory ?? null)
    const previous = new Map(g.attempts.map(a => [a.hash, encode(a)]))
    if (!await protectChange(tx, g, event, actor, limit)) return null
    const value = await change(g, tx)
    if (entry && g.engine.state === 'booked') delete g.engine.replacement
    await persistInventory(tx, g, actor, event, oldInventory)
    const changed = before !== encode(g.engine) || oldInventory !== encode(g.inventory ?? null)
    if (changed || actor !== 'worker') g.version++
    const data = encode(g)
    if (row.data === data) return { g, value }
    const [r] = await tx`UPDATE q_games SET data=${data},revision=revision+1,changed=now()
      WHERE id=${id} RETURNING revision`
    const attempts = g.attempts.filter(a => previous.get(a.hash) !== encode(a))
    const diff = {
      version: g.version, attempts, engine: changed ? g.engine : undefined, reference: g.reference, inventory: g.inventory,
      practiceLineup: event === 'practiceLineup' ? value : undefined,
    }
    await tx`INSERT INTO q_journal(game,revision,command,actor,changes)
      VALUES(${id},${r.revision},${event},${actor},${encode(diff)})`
    for (const leg of g.engine.legs) {
      const a = latest(g, leg)
      if (!a || !attempts.includes(a) || leg.status !== 'paid' || a.evidence?.status !== 'paid' || !a.verified) continue
      const t = transfer(leg, a)
      await tx`INSERT INTO q_payments(hash,game,leg,payer,recipient,principal,observed)
        VALUES(${t.hash},${id},${leg.id},${t.from},${t.to},${String(t.amount)},${new Date(a.verified)})`
    }
    await syncInbox(tx, decode(row.data), g)
    return { g, value }
  })
}

export async function tick(db: DB, p: Profile, port: FiberPort, id: string) {
  const row = await revise(db, p.pool, id, 'worker', 'reserve', async (g, tx) => {
    await weeklyNotices(tx, p, g, Date.now())
    if (p.standing || g.standing) await schedule(tx, p, g, Date.now())
    const job = reserve(g, p, Date.now())
    if (job && managed(p, job)) await recordTrigger(tx, p, g, job)
    return job
  }, undefined, undefined, !!p.standing).catch(error => {
    if (error.code === '40001' || error.code === '40P01') return null
    throw error
  })
  if (!row?.value) return row && p.judge ? advanceGuide(db, p, row.g) : false
  const job = row.value
  const result = managed(p, job) ? await sendStanding(db, p, id, port, job) : await dispatch(port, p, job)
  await revise(db, p.pool, id, 'worker', job.op, async (g, tx) => {
    if (result.denied && g.lease?.token === job.token) await recordDenial(tx, g)
    finish(g, job, result, Date.now())
  })
  return true
}

export async function load(db: DB, p: Profile, id?: string) {
  const rows = id
    ? await db`SELECT data FROM q_games WHERE pool=${p.pool} AND id=${id}`
    : await db`SELECT data FROM q_games WHERE pool=${p.pool} ORDER BY changed DESC`
  return rows.map(r => decode(r.data))
}

export async function operating(db: DB, pool: string) {
  const [row] = await db`SELECT ready FROM q_workers WHERE pool=${pool}
    AND heartbeat > now() - interval '45 seconds'`
  return Boolean(row?.ready)
}
