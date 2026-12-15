import { pitch } from '@quorate/domain'
import { digest } from '../payments/config.ts'
import { decode, encode } from '../payments/journal.ts'
import { authorise, type Context, requireSafe, revisionKey } from './authority.ts'
import { sealedPlan } from './business.ts'
import { outstanding } from './outbox.ts'
import { seriesKind, seriesRequest } from './pool.ts'
import { log, type Tx } from './schema.ts'

export function rehearsalGrant(ctx: Context) {
  const m = authorise(ctx)
  requireSafe(m.rehearsal === 'F26-F30-v1' && m.dailyCount >= 26 &&
    BigInt(m.dailyPrincipal) >= 26n * pitch, 'REHEARSAL_GRANT_REQUIRED')
  return m
}

export async function snapshot(ctx: Context, run: string, event: 'before' | 'after') {
  const m = rehearsalGrant(ctx)
  const [entry] = await ctx.db`SELECT id FROM q_demo_journal WHERE run=${run} AND event=${event}`
  if (entry) return
  const readings: Record<string,string>[] = []
  for (const c of m.channels) {
    const {sender,receiver,outpoint,channelId} = await ctx.port.snapshot(c.actor,'V')
    requireSafe(channelId === c.channel && outpoint === c.outpoint &&
      !sender.offered && !receiver.offered && !sender.received && !receiver.received &&
      sender.local === receiver.remote && receiver.local === sender.remote &&
      sender.local === BigInt(c.outbound) && receiver.local === BigInt(c.reverse), 'BASELINE_MISMATCH')
    readings.push({ actor:c.actor,channel:channelId,outpoint,outbound:String(sender.local),reverse:String(receiver.local) })
  }
  await ctx.db.begin(tx => log(tx,run,event,encode(readings)))
}

async function journal(tx: Tx, id: string) {
  const rows = await tx`SELECT revision,command,actor,recorded,changes FROM q_journal WHERE game=${id} ORDER BY revision`
  requireSafe(rows.length && rows.every((r,i) => Number(r.revision) === i), 'JOURNAL_GAP')
  return digest(encode(rows))
}

export async function freeze(ctx: Context, run: string) {
  const {pool} = rehearsalGrant(ctx)
  return ctx.db.begin(async tx => {
    const [r] = await tx`SELECT r.scenario,g.data FROM q_demo_runs r JOIN q_games g ON g.id=r.game
      WHERE r.run=${run} AND r.pool=${pool} AND r.state='active' AND r.grant_hash=${revisionKey(ctx)} FOR UPDATE`
    requireSafe(r,'ACTIVE_RUN_REQUIRED')
    const g = decode(r.data)
    const result = await sealedPlan(tx,ctx,g,r.scenario)
    requireSafe(result.controlled === (r.scenario === 'A0' ? 0n : pitch) &&
      (r.scenario === 'A0' ? g.engine.state === 'unfilled' : g.engine.state === 'booked'), 'UNEXPECTED_RESULT')
    const detail = encode({source:result.source,journal:await journal(tx,g.id)})
    const [saved] = await tx`SELECT detail FROM q_demo_journal WHERE run=${run} AND event='original'`
    if (saved) requireSafe(saved.detail === detail,'ORIGINAL_CHANGED')
    else await log(tx,run,'original',detail)
  })
}

export async function auditRun(ctx: Context, index: number, observed?: Set<string>) {
  const m = rehearsalGrant(ctx)
  const { resets, evidence } = await ctx.db.begin(async tx => {
    const [r] = await tx`SELECT r.*,g.data FROM q_demo_runs r JOIN q_games g ON g.id=r.game
      WHERE r.pool=${m.pool} AND request=${seriesRequest(index)} AND r.state='retired'`
    requireSafe(r && r.scenario === seriesKind(index) && r.grant_hash === revisionKey(ctx) &&
      r.manifest === encode(ctx.grant), 'MISSING_RECEIPT')
    const g = decode(r.data)
    const result = await sealedPlan(tx,ctx,g,r.scenario)
    const hash = await journal(tx,g.id)
    const events = await tx`SELECT event,detail FROM q_demo_journal WHERE run=${r.run} ORDER BY id`
    const value = (key: string) => events.find(row => row.event === key)?.detail
    requireSafe(value('original') === encode({source:result.source,journal:hash}) &&
      result.source === r.source_digest && r.receipt === result.receipt && String(result.controlled) === r.principal &&
      result.controlled === (r.scenario === 'A0' ? 0n : pitch) && !await outstanding(tx,ctx,r.run,'',g,result),
    'RECEIPT_CHANGED')
    const baseline = encode(m.channels.map(({actor,channel,outpoint,outbound,reverse}) =>
      ({actor,channel,outpoint,outbound,reverse})))
    requireSafe(value('before') === baseline && value('after') === baseline,'UNVERIFIED_BASELINE')
    const resets = await tx`SELECT actor,hash,amount FROM q_demo_credits WHERE run=${r.run} AND status='verified' ORDER BY actor`
    const hashes = resets.map(c => c.hash)
    requireSafe(hashes.length === (index === 26 ? 0 : 10) && new Set(hashes).size === hashes.length,
      'RESET_COUNT_MISMATCH')
    if (index === 1) requireSafe(value('lost-seventh') === hashes[6] && value('resumed-seventh') === hashes[6],
      'LOST_REPLY_NOT_VERIFIED')
    const receipt = JSON.parse(result.receipt)
    const evidence = {
      index, scenario:r.scenario, run:r.run, game:r.game, journal:hash, source:r.source_digest, baseline:digest(baseline),
      gross:receipt.gross, released:receipt.released, returned:receipt.returned, reset:r.principal,
      credits:hashes.length, hashes:digest(encode(hashes)), lostReplyRecovered:index === 1,
    }
    return { resets, evidence }
  })
  // Only an explicit audit re-reads old payments. Release the DB connection
  // before waiting on either wallet. No invoice, send or settle on this path.
  if (observed) for (const credit of resets) {
    requireSafe(!observed.has(credit.hash), 'REUSED_RESET_HASH')
    const result = await ctx.port.observe({
      from: 'V', to: credit.actor, hash: credit.hash, amount: BigInt(credit.amount),
    })
    requireSafe(result.status === 'paid' && result.sender === 'Success' && result.receiver === 'Paid' &&
      result.fee === 0n, 'RESET_WALLET_MISMATCH')
    observed.add(credit.hash)
  }
  return evidence
}
