import { football, pitch } from '@quorate/domain'
import { digest } from '../payments/config.ts'
import { decode, encode, latest, type RecordGame, transfer } from '../payments/journal.ts'
import { authorise, checkChannel, type Context, requireSafe, revisionKey } from './authority.ts'
import { sealedPlan } from './business.ts'
import { outstanding } from './outbox.ts'
import { fixture, log } from './schema.ts'

export type Phase = 'quote'|'pending'|'committed'
export const request = (phase: Phase) => `F28-v1-${phase}`

export async function evidence(ctx: Context, run: string, event: string) {
  const rows = await ctx.db`SELECT detail FROM q_demo_journal WHERE run=${run} AND event=${event}`
  requireSafe(rows.length <= 1,'DUPLICATE_EVIDENCE')
  return rows[0]?.detail as string | undefined
}

export async function save(ctx: Context, run: string, event: string, detail: string) {
  const {pool} = authorise(ctx)
  await ctx.db.begin(async tx => {
    const [current] = await tx`SELECT r.run FROM q_demo_runs r JOIN q_demo_pools p ON r.pool=p.pool
      WHERE r.run=${run} AND p.pool=${pool} AND NOT p.stopped AND p.grant_hash=r.grant_hash
      AND p.grant_hash=${revisionKey(ctx)} AND p.expires>clock_timestamp() FOR UPDATE`
    requireSafe(current,'STALE_RUN')
    const [existing] = await tx`SELECT detail FROM q_demo_journal WHERE run=${run} AND event=${event}`
    if (existing) requireSafe(existing.detail === detail,'EVIDENCE_CHANGED')
    else await log(tx,run,event,detail)
  })
}

function baseline(ctx: Context) {
  return digest(encode(authorise(ctx).channels))
}

export async function checkpoint(ctx: Context, run: string, event: 'before'|'after') {
  if (await evidence(ctx,run,event)) return
  for (const c of authorise(ctx).channels) await checkChannel(ctx,c,0n)
  await save(ctx,run,event,baseline(ctx))
}

export async function quoteProof(ctx: Context, run: string) {
  const [q] = await ctx.db`SELECT r.started,r.until_at,r.game,j.recorded FROM q_demo_runs r
    JOIN q_demo_journal j ON j.run=r.run AND j.event='quote-expired'
    WHERE r.run=${run} AND r.pool=${ctx.p.pool} AND r.request=${request('quote')} AND r.state='abandoned'
    AND r.principal IS NULL AND NOT EXISTS (SELECT 1 FROM q_games WHERE id=r.game)
    AND NOT EXISTS (SELECT 1 FROM q_demo_credits WHERE run=r.run)`
  requireSafe(q && q.until_at.getTime() - q.started.getTime() >= 60_000 &&
    (!ctx.p.database || q.recorded >= q.until_at) && await evidence(ctx,run,'before') === baseline(ctx) &&
    await evidence(ctx,run,'after') === baseline(ctx),'UNVERIFIED_QUOTE')
  return {run,game:q.game,expired:q.until_at,holds:0}
}

function transfers(g: RecordGame) {
  return g.engine.legs.map(l => {
    const a = latest(g,l)
    requireSafe(a?.sent && !a.approval && !a.unobserved && l.verified && l.kind === 'hold','MISSING_ORIGINAL')
    return transfer(l,a)
  })
}

export async function abandonAtHolds(ctx: Context, run: string, g: RecordGame) {
  const pending = g.engine.players.length === 1
  const cutoff = Date.parse(g.slot.deadline)
  const original = transfers(g)
  requireSafe(g.engine.state === 'open' && g.inventory?.status === 'leased' &&
    original.length === (pending ? 3 : 24) && g.attempts.length === original.length,'UNEXPECTED_HOLDS')
  for (const t of original) {
    const ev = await ctx.port.observe(t)
    requireSafe(ev.status === 'held' && ev.sender === 'Inflight' && ev.receiver === 'Received' &&
      ev.fee === 0n && (ev.marginMs ?? 0) > 360000 + cutoff - Date.now(),'UNSAFE_HOLD')
  }
  const at = Date.now()
  requireSafe(at < cutoff,'LATE_HOLDS')
  await save(ctx,run,'holds',encode({at,hashes:digest(encode(original))}))
}

async function validateJournal(ctx: Context, run: string, g: RecordGame, paid: boolean) {
  const entries = await ctx.db`SELECT revision,command,actor,recorded,changes FROM q_journal
    WHERE game=${g.id} ORDER BY revision`
  const journal = digest(encode(entries))
  const actors = entries.filter(e => e.actor !== 'worker').map(e => [e.actor,e.command])
  const expected = [['P01','create'],['V','grant'],...g.engine.players.map(p => [p.id,'join'])]
  if (paid) expected.push(['P01','close'],['V','confirm'])
  requireSafe(entries.every((e,i) => Number(e.revision) === i) && encode(actors) === encode(expected) &&
    g.engine.players.length === (paid ? 10 : 1) && g.engine.players[0].id === 'P01' &&
    g.attempts.length === (paid ? 24 : 3),'UNEXPECTED_JOURNAL')
  const cutoff = Date.parse(g.slot.deadline)
  const held = JSON.parse(await evidence(ctx,run,'holds') ?? '{}')
  requireSafe(held.at >= Date.parse(g.inventory?.grantedAt ?? '') && held.at < cutoff &&
    held.hashes === digest(encode(transfers(g))), 'HOLD_EVIDENCE_CHANGED')
  const decision = entries.find(e => paid ? e.command === 'close' : decode(e.changes).engine?.state === 'cancelled')
  const engine = decision && decode(decision.changes).engine
  requireSafe(decision && engine && engine.state === (paid ? 'settling' : 'cancelled') &&
    engine.legs.length === g.attempts.length && engine.legs.every(l => l.status === 'held' &&
      l.decision === (paid && l.amount === football[0].share ? 'settle' : 'cancel')) &&
    (!ctx.p.database || (paid ? decision.recorded.getTime() < cutoff : decision.recorded.getTime() >= cutoff)),
  'INVALID_DECISION')
  if (paid) {
    const expiry = entries.find(e => decode(e.changes).engine?.expired)
    requireSafe(expiry?.actor === 'worker' && expiry.command === 'reserve' &&
      (!ctx.p.database || expiry.recorded.getTime() >= Date.parse(g.slot.startsAt)), 'MISSING_KICKOFF')
  } else {
    requireSafe(g.attempts.every(a => a.verified && a.verified >= cutoff) &&
      g.engine.legs.reduce((sum,l) => sum+l.amount,0n) === football[2].share,'EARLY_RELEASE')
  }
  return journal
}

export async function verifyRun(ctx: Context, run: string, phase: Exclude<Phase,'quote'>, freeze: boolean) {
  const paid = phase === 'committed'
  const [row] = await ctx.db`SELECT r.*,g.data FROM q_demo_runs r JOIN q_games g ON r.game=g.id AND r.pool=g.pool
    WHERE r.pool=${ctx.p.pool} AND r.run=${run} AND r.request=${request(phase)}`
  requireSafe(row && row.manifest === encode(ctx.grant) && row.grant_hash === revisionKey(ctx) &&
    row.scenario === 'A' && row.state === (freeze ? 'active' : 'retired'),'UNVERIFIED_RUN')
  const g = decode(row.data)
  const deadline = Date.parse(g.slot.deadline)
  requireSafe(g.engine.state === (paid ? 'booked' : 'cancelled') && fixture(g) === row.fixture &&
    deadline > row.started.getTime() + 120000 && deadline <= row.started.getTime() + 150000 &&
    g.inventory?.calendarReference === `F28-${g.id}` && g.inventory?.practice,'FIXTURE_CHANGED')
  const journal = await validateJournal(ctx,run,g,paid)
  const result = await ctx.db.begin(async tx => {
    const plan = await sealedPlan(tx,ctx,g,'A')
    const [calendar] = await tx`SELECT status,fence FROM q_venue_slots WHERE game=${g.id}`
    requireSafe(calendar?.status === (paid ? 'booked' : 'released') && String(calendar.fence) === g.inventory?.fence &&
      plan.controlled === (paid ? pitch : 0n),'UNVERIFIED_INVENTORY')
    if (!freeze) requireSafe(row.source_digest === plan.source && row.receipt === plan.receipt &&
      row.principal === String(plan.controlled) && !await outstanding(tx,ctx,run,'',g,plan),'RECEIPT_CHANGED')
    return plan
  })
  const original = encode({journal,source:result.source})
  const credits = await ctx.db`SELECT hash,actor,amount FROM q_demo_credits WHERE run=${run} ORDER BY actor`
  requireSafe(credits.length === (paid && !freeze ? 10 : 0) && await evidence(ctx,run,'before') === baseline(ctx),
    'UNEXPECTED_CREDITS')
  const business = transfers(g)
  const hashes = new Set<string>()
  for (const t of [...business,...credits.map(c => ({from:'V',to:c.actor,amount:BigInt(c.amount),hash:c.hash}))]) {
    const ev = await ctx.port.observe(t)
    const collected = t.from === 'V' || (paid && t.amount === football[0].share)
    requireSafe(!hashes.has(t.hash) && ev.fee === 0n && (collected ?
      ev.status === 'paid' && ev.sender === 'Success' && ev.receiver === 'Paid' :
      ev.status === 'released' && ev.sender === 'Failed' && ['Expired','Cancelled'].includes(ev.receiver)),
    'WALLET_PROOF_CHANGED')
    hashes.add(t.hash)
  }
  if (freeze) {
    for (const c of authorise(ctx).channels) await checkChannel(ctx,c,paid ? football[0].share : 0n)
    await save(ctx,run,'original',original)
  } else requireSafe(await evidence(ctx,run,'original') === original && await evidence(ctx,run,'after') === baseline(ctx),
    'ORIGINAL_CHANGED')
  return {run,game:g.id,deadline:g.slot.deadline,kickoff:g.slot.startsAt,journal,source:result.source,
    principal:String(result.controlled),released:paid ? 14 : 3,credits:credits.length,hashes:[...hashes]}
}
