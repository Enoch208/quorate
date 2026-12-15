import { setTimeout as wait } from 'node:timers/promises'
import { pitch } from '@quorate/domain'
import { digest } from '../payments/config.ts'
import { encode, latest, transfer } from '../payments/journal.ts'
import type { Transfer } from '../payments/port.ts'
import { checkChannel, type Context, now, requireSafe, revisionKey } from './authority.ts'
import { sealedPlan, terminal } from './business.ts'
import { controlled, independentPosition, mixedGrant, share } from './mixed-authority.ts'
import type { Bound } from './mixed-run.ts'
import { outstanding } from './outbox.ts'
import { limits } from './pool.ts'
import { log } from './schema.ts'
import { sweep } from './worker.ts'

function teamOnly(ctx:Context,run:string): Context {
  const port = ctx.port
  const guard = async (t:Transfer) => {
    requireSafe(t.from==='V' && t.to !== 'P10' && t.amount===share &&
      mixedGrant(ctx).channels.some(c=>c.actor===t.to && c.key===ctx.p.nodes[t.to].key),
    'F29_UNAPPROVED_RESET')
    const [entry] = await ctx.db`SELECT actor FROM q_demo_credits
      WHERE run=${run} AND hash=${t.hash} AND actor=${t.to}
      AND destination=${ctx.p.nodes[t.to].key} AND amount=${String(t.amount)}`
    requireSafe(entry,'F29_CREDIT_CHANGED')
    return t
  }
  return {...ctx,port:{
    ...port,offer:undefined,
    invoice:async(t,secret)=>port.invoice(await guard(t),secret),
    send:async(t,address,approve)=>port.send(await guard(t),address,approve),
    observe:async t=>port.observe(await guard(t)),
    settle:async(t,secret)=>port.settle(await guard(t),secret),
    cancel:async t=>port.cancel(await guard(t)),
  }}
}

async function independent(ctx:Context,{run,g,before}:Bound) {
  const [leg,...others] = g.engine.legs.filter(l=>l.player==='P10')
  const a = leg && latest(g,leg)
  requireSafe(leg?.status==='paid' && !others.length && leg.kind==='hold' && leg.amount===share &&
    a?.approval?.status==='approved' && a.approval.until<=Date.parse(g.slot.deadline) &&
    a.verified && a.stage==='done' && a.sent,'F29_PERSONAL_APPROVAL_MISSING')
  const receipt = await ctx.port.observe(transfer(leg,a))
  requireSafe(receipt.status==='paid' && receipt.sender==='Success' && receipt.receiver==='Paid' &&
    receipt.fee===0n,'F29_PERSONAL_PAYMENT_UNVERIFIED')
  const after = await independentPosition(ctx)
  requireSafe(before.channelId===after.channelId && before.outpoint===after.outpoint &&
    BigInt(before.outbound)-BigInt(after.outbound)===share &&
    BigInt(after.reverse)-BigInt(before.reverse)===share,'F29_PERSONAL_BALANCE_CHANGED')
  const [bad] = await ctx.db`SELECT actor FROM q_demo_credits WHERE run=${run}
    AND (actor='P10' OR destination=${ctx.p.nodes.P10.key} OR hash=${a.hash}) LIMIT 1`
  requireSafe(!bad,'F29_PERSONAL_CREDIT')
  return {payment:digest(a.hash),position:digest(encode([before,after]))}
}

// A matching net balance can conceal a missing payment or a release on the
// wrong hash. Re-read the individual wallet receipts before authorising resets.
async function teamReceipts(ctx:Context,{g}:Bound) {
  const roster = new Set(mixedGrant(ctx).channels.map(c => c.actor))
  for (const leg of g.engine.legs) {
    if (leg.player==='P10') continue
    const a = latest(g,leg)
    requireSafe(roster.has(leg.player) && leg.kind==='hold' && a?.verified && a.evidence &&
      !a.approval && a.sent && a.stage==='done','F29_TEAM_RECEIPT_REQUIRED')
    const receipt = await ctx.port.observe(transfer(leg,a))
    requireSafe(receipt.fee===0n && receipt.status===a.evidence.status &&
      receipt.sender===a.evidence.sender && receipt.receiver===a.evidence.receiver,
    'F29_TEAM_RECEIPT_CHANGED')
  }
}

async function evidence(ctx:Context,b:Bound,freeze:boolean) {
  const {run,g} = b
  const m = mixedGrant(ctx)
  requireSafe(terminal(g,now(ctx)) && g.engine.state==='booked','F29_NOT_TERMINAL')
  const proof = await independent(ctx,b)
  await teamReceipts(ctx,b)
  const result = await ctx.db.begin(async tx=>{
    const [row] = await tx`SELECT r.*, g.data,p.stopped,p.grant_hash AS current_hash FROM q_demo_runs r
      JOIN q_games g ON g.id=r.game AND g.pool=r.pool JOIN q_demo_pools p ON p.pool=r.pool
      WHERE r.run=${run} AND r.pool=${m.pool} AND r.game=${g.id}`
    requireSafe(row && !row.stopped && row.grant_hash===revisionKey(ctx) && row.current_hash===row.grant_hash &&
      row.data===encode(g) && row.scenario==='A' && ['active','sealed','retired'].includes(row.state),
    'F29_SOURCE_CHANGED')
    const plan = await sealedPlan(tx,ctx,g,'A')
    const {receipt,controlled:amount,source,targets} = plan
    const original = JSON.parse(receipt)
    requireSafe(amount===controlled && targets.length===9 && targets.every((t,i)=>
      t.actor===m.channels[i].actor && t.destination===m.channels[i].key && t.amount===String(share)) &&
      original.excluded===String(share) && original.gross===String(pitch) && original.returned==='0',
    'F29_PLAN_MISMATCH')
    const events = await tx`SELECT revision,actor,command,changes,recorded FROM q_journal
      WHERE game=${g.id} ORDER BY revision`
    requireSafe(events.length && events.every((e,i)=>Number(e.revision)===i) &&
      events.filter(e=>e.command==='join' && e.actor==='P10').length===1,'F29_BOOKING_JOURNAL')
    const journal = digest(encode(events))
    const detail = encode({source,journal,...proof})
    const entries = await tx`SELECT detail FROM q_demo_journal WHERE run=${run} AND event='F29-original'`
    if (entries.length || row.state!=='active')
      requireSafe(entries.length===1 && entries[0].detail===detail,'F29_JOURNAL_CHANGED')
    else if (freeze) await log(tx,run,'F29-original',detail)
    if (row.state==='active') {
      await limits(ctx,tx,amount)
      const [credit] = await tx`SELECT run FROM q_demo_credits WHERE run=${run} LIMIT 1`
      requireSafe(!credit,'F29_UNSEALED_RESET')
    } else {
      requireSafe(row.source_digest===source && row.receipt===receipt && row.principal===String(amount),
        'F29_RECEIPT_CHANGED')
      const job = await outstanding(tx,ctx,run,'',g,plan)
      if (row.state==='retired') requireSafe(!job,'F29_INCOMPLETE_RESET')
    }
    return {
      state:String(row.state),source,journal,...proof,controlled:String(amount),
      excluded:original.excluded as string,gross:original.gross as string,released:original.released as string,
    }
  })
  if (result.state !== 'sealed')
    for (const c of m.channels) await checkChannel(ctx,c,result.state==='retired'?0n:share)
  return result
}

export async function reconcile(ctx:Context,b:Bound,mode:string) {
  const port = teamOnly(ctx,b.run)
  const first = await evidence(ctx,b,mode==='recycle')
  if (first.state !== 'retired') {
    requireSafe(mode!=='audit','F29_NOT_RETIRED')
    const plan = await sweep(port)
    requireSafe(plan.status==='plan' && plan.run===b.run && plan.amount===String(controlled),'F29_NOT_PLANNED')
    if (mode==='plan') return {...first,status:'plan',targets:9}
    requireSafe(mode==='recycle','F29_ARGUMENTS')
    for (let n=0; n<60; n++) {
      const step = await sweep(port,true)
      requireSafe(step.run===b.run,'F29_RUN_CHANGED')
      if (step.status==='retired') break
      requireSafe(['verified','sending','settling','busy'].includes(step.status),'F29_RECONCILE_ORIGINAL')
      if (n===59) return {...first,status:'reconciling'}
      if (step.status!=='verified') await wait(500)
    }
  }
  const after = first.state==='retired' ? first : await evidence(ctx,b,false)
  requireSafe(after.state==='retired' && first.source===after.source && first.position===after.position,
    'F29_POSITION_CHANGED')
  const credits = await ctx.db`SELECT actor,hash,amount FROM q_demo_credits
    WHERE run=${b.run} AND status='verified' ORDER BY actor`
  requireSafe(credits.length===9 && new Set(credits.map(c=>c.hash)).size===9,'F29_RESET_COUNT')
  for (const c of credits) {
    const ev = await port.port.observe({from:'V',to:c.actor,hash:c.hash,amount:BigInt(c.amount)})
    requireSafe(ev.sender==='Success' && ev.receiver==='Paid' && ev.status==='paid' && ev.fee===0n,'F29_RESET_PROOF')
  }
  return {...after,status:'retired',credits:credits.length,hashes:digest(encode(credits.map(c=>c.hash)))}
}
