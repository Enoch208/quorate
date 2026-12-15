import { createHmac, randomBytes } from 'node:crypto'
import { football } from '@quorate/domain'
import type { DB } from '../payments/store.ts'
import { type Context, fingerprint, requireSafe, revisionKey } from './authority.ts'
import type { Tx } from './schema.ts'

export async function migrateSpare(tx: Tx) {
  await tx`CREATE TABLE IF NOT EXISTS q_demo_spares(
    pool text PRIMARY KEY REFERENCES q_demo_pools(pool), old_pool text NOT NULL REFERENCES q_demo_pools(pool),
    grant_hash text NOT NULL, plan_signature text NOT NULL, started timestamptz NOT NULL DEFAULT clock_timestamp(),
    day date NOT NULL, reverse_hash text UNIQUE NOT NULL, forward_hash text UNIQUE NOT NULL,
    CHECK(pool<>old_pool AND reverse_hash<>forward_hash))`
  await tx`CREATE TABLE IF NOT EXISTS q_demo_spare_log(
    pool text REFERENCES q_demo_spares(pool), step integer NOT NULL CHECK(step BETWEEN 0 AND 7),
    recorded timestamptz NOT NULL DEFAULT clock_timestamp(), evidence text NOT NULL, signature text NOT NULL,
    PRIMARY KEY(pool,step))`
}

export const steps = ['planned','reverse-sending','reverse-held','reverse-released',
  'canary-sending','canary-held','canary-released','verified'] as const

export const size = football[0].share
export type Plan = { pool: string; primary: string; grant: string; reverse: string; forward: string; day: string }
export type Entry = { step: number; recorded: Date; evidence: string; signature: string }
export type Drill = { plan: Plan; events: Entry[] }
const sign = (ctx: Context, plan: Plan, step: number, evidence: string) =>
  createHmac('sha256',ctx.p.key).update(JSON.stringify(['F30-hold-v1',plan,step,evidence])).digest('hex')
const randomHash = () => `0x${randomBytes(32).toString('hex')}`

export async function register(tx: Tx, ctx: Context, primary: string, day: string) {
  const plan = { pool:ctx.p.pool, primary, grant:revisionKey(ctx), reverse:randomHash(), forward:randomHash(), day }
  await tx`INSERT INTO q_demo_spares(pool,old_pool,grant_hash,plan_signature,reverse_hash,forward_hash,day)
    VALUES(${plan.pool},${primary},${plan.grant},${sign(ctx,plan,-1,'')},${plan.reverse},${plan.forward},${day})`
  await append(tx,ctx,plan,0,{ maximumHold:String(size), settlement:false })
}

export async function append(sql: DB | Tx, ctx: Context, plan: Plan, step: number, data: object) {
  const evidence = JSON.stringify({ phase:steps[step], ...data })
  const signature = sign(ctx,plan,step,evidence)
  const [record] = await sql`INSERT INTO q_demo_spare_log(pool,step,evidence,signature)
    SELECT ${plan.pool},${step},${evidence},${signature}
    WHERE (SELECT count(*) FROM q_demo_spare_log WHERE pool=${plan.pool})=${step}
    ON CONFLICT DO NOTHING RETURNING step`
  requireSafe(record, 'SPARE_RACE')
}

export async function journal(sql: DB | Tx, ctx: Context): Promise<Drill | undefined> {
  const [row] = await sql`SELECT pool,old_pool,grant_hash,plan_signature,reverse_hash,forward_hash,day::text AS day
    FROM q_demo_spares WHERE pool=${ctx.p.pool}`
  if (!row) return
  const plan = { pool:row.pool,primary:row.old_pool,grant:row.grant_hash,reverse:row.reverse_hash,forward:row.forward_hash,day:row.day }
  requireSafe(row.plan_signature === sign(ctx,plan,-1,''), 'SPARE_AUTHORITY_CHANGED')
  const events = await sql<Entry[]>`SELECT step,recorded,evidence,signature FROM q_demo_spare_log WHERE pool=${plan.pool} ORDER BY step`
  requireSafe(events.length && events.every((e,i) => i === e.step && sign(ctx,plan,i,e.evidence) === e.signature),
    'SPARE_EVIDENCE_CHANGED')
  return { plan, events }
}

export async function gateSpare(ctx: Context, sql: DB | Tx) {
  const run = await journal(sql,ctx)
  if (!run && !ctx.grant.manifest.spare) return
  requireSafe(run && run.events.length === steps.length, 'SPARE_CHECK_REQUIRED')
  if (ctx.grant.manifest.spare)
    requireSafe(run.plan.grant === revisionKey(ctx), 'SPARE_GRANT_CHANGED')
}

export async function checkFence(tx: Tx, ctx: Context, plan: Plan) {
  const [allowed] = await tx`SELECT p.pool FROM q_demo_pools p JOIN q_demo_pools old ON old.pool=${plan.primary}
    WHERE p.pool=${plan.pool} AND NOT p.stopped AND old.stopped AND p.authority=${fingerprint(ctx)}
    AND p.grant_hash=${plan.grant} AND p.expires>clock_timestamp()
    AND (clock_timestamp() AT TIME ZONE 'UTC')::date=${plan.day}
    AND NOT EXISTS(SELECT 1 FROM q_demo_runs WHERE pool=p.pool AND state NOT IN ('retired','abandoned')) FOR UPDATE OF p`
  requireSafe(allowed && revisionKey(ctx) === plan.grant, 'SPARE_FENCED')
}
