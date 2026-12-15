import { randomBytes } from 'node:crypto'
import { gateSpare } from './spare-gate.ts'
import { pitch, unit } from '@quorate/domain'
import { createGame } from '../payments/booking.ts'
import { digest } from '../payments/config.ts'
import { encode, type RecordGame } from '../payments/journal.ts'
import { lockWalletUse } from '../payments/standing-log.ts'
import { operating, publish, type DB } from '../payments/store.ts'
import {
  authorise, type Context, fingerprint, now, preflight, Refusal, requireSafe, revisionKey, type Scenario,
} from './authority.ts'
import { fixture, type Lease, lockPool, log, type Tx } from './schema.ts'

export const dateKey = (ctx: Context) => new Date(now(ctx)).toISOString().slice(0, 10)
export async function limits(ctx: Context, sql: Tx | DB, spend: bigint) {
  const m = authorise(ctx)
  const [used] = await sql`SELECT count(*)::integer AS count,coalesce(sum(principal),0)::text AS spent
    FROM q_demo_runs WHERE pool=${m.pool} AND budget_day=${dateKey(ctx)} AND principal>0`
  const room = BigInt(m.dailyPrincipal) - BigInt(used.spent)
  requireSafe(!spend || (used.count < m.dailyCount && room >= spend && spend <= pitch), 'DAILY_LIMIT')
  return { remaining: room.toString(), runsLeft: m.dailyCount - used.count }
}

const walletKeys = (ctx: Context) => Object.values(ctx.p.nodes).map(node => node.key).sort()

async function checkWalletUse(sql: Tx | DB, wallets: string[]) {
  const [shared] = await sql`SELECT 1 FROM q_standing_authority WHERE wallet IN ${sql(wallets)} LIMIT 1`
  requireSafe(!shared, 'STANDING_WALLET')
}

export async function enrol(tx: Tx, ctx: Context) {
  const m = authorise(ctx)
  const hash = revisionKey(ctx)
  const [current] = await tx`SELECT * FROM q_demo_pools WHERE pool=${m.pool} FOR UPDATE`
  if (current) {
    requireSafe(current.authority === fingerprint(ctx) && (m.revision > current.revision ||
      (m.revision === current.revision && current.grant_hash === hash && !current.stopped)), 'REVOKED_GRANT')
  }
  const [outside] = await tx`SELECT g.id FROM q_games g WHERE g.pool=${m.pool} AND NOT EXISTS (
    SELECT 1 FROM q_demo_runs r WHERE r.pool=g.pool AND r.game=g.id AND r.state='retired') LIMIT 1`
  requireSafe(!outside, 'POOL_NOT_ISOLATED')
  const wallets = walletKeys(ctx)
  for (const wallet of wallets) await lockWalletUse(tx, wallet)
  await checkWalletUse(tx, wallets)
  await tx`INSERT INTO q_demo_pools(pool,authority,revision,grant_hash,expires,checked)
    VALUES(${m.pool},${fingerprint(ctx)},${m.revision},${hash},${new Date(m.validUntil)},clock_timestamp())
    ON CONFLICT(pool) DO UPDATE SET revision=excluded.revision,grant_hash=excluded.grant_hash,
    expires=excluded.expires,stopped=false,checked=clock_timestamp()`
  const identities = [m.venue, `field/${m.resource.toLowerCase()}`, ...m.channels.flatMap(c => [c.key, c.outpoint, c.channel])]
  for (const value of identities.sort()) {
    const [bound] = await tx`INSERT INTO q_demo_bindings(identity,pool) VALUES(${value},${m.pool})
      ON CONFLICT(identity) DO UPDATE SET identity=excluded.identity WHERE q_demo_bindings.pool=excluded.pool RETURNING pool`
    requireSafe(bound, 'SHARED_IDENTITY')
  }
}

const requested = (ctx: Context, kind: Scenario) => kind === 'A0' ? 0n : ctx.grant.manifest.independent ? pitch * 9n / 10n : pitch

export const seriesRequest = (index: number) => `F26-F30-v1-${String(index).padStart(2, '0')}`
export const seriesKind = (index: number) => index === 27 ? 'B' : index === 26 ? 'A0' : 'A'

export async function health(ctx: Context, scenario: Scenario = 'A') {
  try {
    const m = authorise(ctx)
    const [record] = await ctx.db`SELECT p.*, r.state, r.reason, r.started, r.run,
      (SELECT count(*)::int FROM q_demo_credits c WHERE c.run=r.run AND status <> 'verified') AS backlog
      FROM q_demo_pools p LEFT JOIN q_demo_runs r ON p.pool=r.pool AND r.state NOT IN ('retired','abandoned')
      WHERE p.pool=${m.pool}`
    if (record?.state) return { status: record.state, reason: record.reason, backlog: record.backlog, ready: false }
    if (record) requireSafe(!record.stopped && record.grant_hash === revisionKey(ctx) &&
      record.authority === fingerprint(ctx), 'INACTIVE_GRANT')
    const [unknown] = await ctx.db`SELECT id FROM q_games WHERE pool=${m.pool} AND NOT EXISTS
      (SELECT 1 FROM q_demo_runs WHERE game=id AND state='retired') LIMIT 1`
    requireSafe(!unknown && m.scenarios.includes(scenario), 'UNAVAILABLE_POOL')
    requireSafe(await operating(ctx.db, m.pool), 'PAYMENT_WORKER_STALE')
    await checkWalletUse(ctx.db, walletKeys(ctx))
    const room = await limits(ctx, ctx.db, requested(ctx, scenario))
    await gateSpare(ctx, ctx.db)
    await preflight(ctx)
    const minimum = (side: 'outbound' | 'reverse') => m.channels.map(c => BigInt(c[side])).reduce((a,b) => {
      if (a < b) return a
      return b
    })
    return {
      status: 'ready', ready: true, ...room, rotated: record?.rotated, expires: new Date(m.validUntil),
      outbound: minimum('outbound').toString(), reverse: minimum('reverse').toString(),
      warning: minimum('outbound') < 90n * unit || room.runsLeft * 5 <= m.dailyCount ||
        BigInt(room.remaining) * 5n <= BigInt(m.dailyPrincipal) || m.validUntil - now(ctx) < 172800000,
    }
  } catch (error) {
    return { status: 'queue', ready: false, reason: error instanceof Refusal ? error.message : 'CHECK_UNAVAILABLE' }
  }
}

export async function selectPool(fleet: Context[], scenario: Scenario) {
  for (const ctx of fleet) {
    if ((await health(ctx, scenario)).ready) return { status: 'ready', pool: ctx.p.pool }
  }
  return { status: 'queue', pool: null }
}

export async function reservePool(ctx: Context, request: string, scenario: Scenario, g: RecordGame): Promise<Lease> {
  const m = authorise(ctx)
  if (m.abandon) requireSafe(ctx.abandon && ['F28-v1-quote', 'F28-v1-pending', 'F28-v1-committed'].includes(request) &&
    scenario === 'A', 'INVALID_REQUEST')
  requireSafe(/^[a-zA-Z0-9_-]{12,80}$/.test(request) && m.scenarios.includes(scenario) &&
    g.pool === m.pool && g.inventory?.practice && g.inventory.resource === m.resource &&
    g.slot.inventory?.resource === m.resource && g.slot.inventory.practice &&
    Date.parse(g.slot.deadline) > now(ctx) + 120000 && Date.parse(g.slot.startsAt) > Date.parse(g.slot.deadline),
  'INVALID_REQUEST')
  requireSafe(await operating(ctx.db, m.pool), 'PAYMENT_WORKER_STALE')
  await preflight(ctx)
  const index = Number(request.slice(-2))
  if (m.rehearsal) requireSafe(index >= 1 && index <= 27 && request === seriesRequest(index) &&
    scenario === seriesKind(index), 'UNAPPROVED_REHEARSAL')
  return ctx.db.begin(async tx => {
    await lockPool(tx, m.pool)
    const [previous] = await tx`SELECT run,game,scenario FROM q_demo_runs WHERE pool=${m.pool} AND request=${request}`
    if (previous) {
      requireSafe(previous.scenario === scenario, 'REQUEST_MISMATCH')
      return { run: previous.run, game: previous.game, token: '' }
    }
    await tx`UPDATE q_demo_runs SET state='abandoned' WHERE pool=${m.pool} AND state='quoted' AND until_at<=${new Date(now(ctx))}`
    const [busy] = await tx`SELECT run FROM q_demo_runs WHERE pool=${m.pool} AND state NOT IN ('retired','abandoned')`
    requireSafe(!busy, 'POOL_BUSY')
    if (m.rehearsal && index > 1) {
      const [prev] = await tx`SELECT run FROM q_demo_runs WHERE pool=${m.pool} AND state='retired'
        AND request=${seriesRequest(index - 1)} AND grant_hash=${revisionKey(ctx)}`
      requireSafe(prev, 'PREVIOUS_RUN_INCOMPLETE')
    }
    await gateSpare(ctx, tx)
    await enrol(tx, ctx)
    await limits(ctx, tx, requested(ctx, scenario))
    const run = randomBytes(24).toString('hex')
    const token = randomBytes(32).toString('hex')
    await tx`INSERT INTO q_demo_runs(run,pool,request,game,token,fixture,scenario,grant_hash,manifest,started,until_at,state)
      VALUES(${run},${m.pool},${request},${g.id},${digest(token)},${fixture(g)},${scenario},
      ${revisionKey(ctx)},${encode(ctx.grant)},${new Date(now(ctx))},${new Date(now(ctx)+60000)},'quoted')`
    await log(tx, run, 'quoted', scenario)
    return { run, game: g.id, token }
  })
}

export async function start(ctx: Context, request: string, scenario: Scenario) {
  const { p, db } = ctx
  const m = authorise(ctx)
  const [existing] = await db`SELECT run,game,scenario,state FROM q_demo_runs WHERE pool=${p.pool} AND request=${request}`
  if (existing) {
    requireSafe(existing.scenario === scenario, 'REQUEST_MISMATCH')
    return existing
  }
  requireSafe(p.slot && p.inventory && m.scenarios.includes(scenario), 'MISSING_TEMPLATE')
  const at = (minutes: number) => new Date(now(ctx) + minutes * 60_000).toISOString()
  const kickoff = m.rehearsal ? 30 + Number(request.slice(-2)) : 30
  const inventory = { ...p.inventory, endsAt: at(kickoff + (m.rehearsal ? 1 : 60)) }
  const fresh = { ...p, inventory, slot: { ...p.slot, inventory, deadline: at(10), startsAt: at(kickoff) } }
  const g = createGame(fresh, 'P01')
  const lease = await reservePool(ctx, request, scenario, g)
  if (lease.token) requireSafe(await publish(db, g, fresh, undefined, lease), 'SLOT_UNAVAILABLE')
  return { run: lease.run, game: lease.game }
}

export async function stop(db: DB, pool: string) {
  await db`UPDATE q_demo_pools SET stopped=true WHERE pool=${pool}`
}
