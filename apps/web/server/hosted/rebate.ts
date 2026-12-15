import { check } from '../fiber/rpc.ts'
import type { DB } from '../payments/store.ts'
import { digest, maxFee, type Pins, principal, verifyEnvelope } from './proof.ts'
import { dispatch, identify, identity, inspect, prepare, type Venue } from './venue.ts'

export type Rebate = {
  pins:Pins
  venue:Venue
  db:DB
  pending?:unknown
  receipt?:unknown
  approval?:string
}

async function migrate(db: DB) {
  await db.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('quorate.f17.migrate',0))`
    await tx`CREATE TABLE IF NOT EXISTS q_hosted_rebates(
      claim text PRIMARY KEY, hash text NOT NULL UNIQUE, owner_digest text NOT NULL, invoice_digest text NOT NULL UNIQUE,
      approval text NOT NULL UNIQUE, baseline jsonb NOT NULL, outpoint text NOT NULL, expires timestamptz NOT NULL,
      principal bigint NOT NULL, max_fee bigint NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(),
      state text NOT NULL CHECK(state IN ('dispatching','awaiting-receipt','received','failed')),
      proof jsonb, verified timestamptz)`
    await tx`CREATE UNIQUE INDEX IF NOT EXISTS q_hosted_active_channel ON q_hosted_rebates(outpoint)
      WHERE state <> 'received'`
    await tx`CREATE TABLE IF NOT EXISTS q_hosted_events(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, claim text NOT NULL REFERENCES q_hosted_rebates(claim),
      at timestamptz NOT NULL DEFAULT clock_timestamp(), event text NOT NULL, proof jsonb NOT NULL)`
  })
}

async function find(ctx: Rebate) {
  const {db,pins:p} = ctx
  const [r] = await db`SELECT * FROM q_hosted_rebates WHERE claim=${p.claim}`
  if (r) check(r.owner_digest === identity(p) && r.principal === String(principal) && r.max_fee === String(maxFee),
    'HOSTED_CLAIM_MISMATCH')
  return r
}

async function observe(ctx: Rebate) {
  const {db,pins:p,venue} = ctx
  const r = await find(ctx)
  check(r,'HOSTED_UNKNOWN_CLAIM')
  const a = ctx.receipt ? verifyEnvelope(p,ctx.receipt,'received') : null
  if (a) check(a.hash === r.hash && digest(a.invoice) === r.invoice_digest,'HOSTED_ORIGINAL_REQUIRED')
  const base = { claim:p.claim,hash:r.hash,principal:String(principal) }
  if (r.state === 'received') {
    check(r.proof?.payer?.status === 'Success' && r.proof?.receipt?.hash === r.hash && r.verified &&
      (!a || a.signature === r.proof.receipt.signature),'HOSTED_SEAL_CHANGED')
    return {...base,status:'received',fee:r.proof.payer.fee,verified:r.verified}
  }
  const payer = await inspect(p,venue,r.hash,r.baseline)
  if (payer.status !== 'Failed' && payer.status !== 'Success') {
    check(r.state === 'dispatching','HOSTED_CONFLICT')
    return {...base,status:'checking',payer:payer.status}
  }
  const state = payer.status === 'Failed' ? 'failed' : a ? 'received' : 'awaiting-receipt'
  check(state !== 'failed' || !a,'HOSTED_CONFLICT')
  const receipt = a && { hash:a.hash,version:a.version,before:a.before,after:a.after,
    commitment:a.commitment,recovery:a.recovery,signature:a.signature }
  const proof = JSON.stringify({payer,receipt})
  const verified = await db.begin(async tx => {
    const [old] = await tx`SELECT state,verified FROM q_hosted_rebates
      WHERE claim=${p.claim} AND hash=${r.hash} AND approval=${r.approval} FOR UPDATE`
    check(old && (old.state === 'dispatching' || old.state === state ||
      (old.state === 'awaiting-receipt' && state === 'received')),'HOSTED_CONFLICT')
    if (old.state === state) return old.verified
    const [saved] = await tx`UPDATE q_hosted_rebates SET state=${state},proof=${proof}::text::jsonb,
      verified=CASE WHEN ${state}='received' THEN clock_timestamp() END WHERE claim=${p.claim} RETURNING verified`
    await tx`INSERT INTO q_hosted_events(claim,event,proof) VALUES(${p.claim},${state},${proof}::text::jsonb)`
    return saved.verified
  })
  return {...base,status:state,fee:payer.fee,verified}
}

export async function rebate(ctx: Rebate, mode:'plan'|'send'|'check') {
  const { db, pins:p, venue } = ctx
  await identify(p,venue)
  if (mode === 'check') return observe(ctx)
  const a = verifyEnvelope(p,ctx.pending,'pending')
  if (mode === 'send') {
    check(typeof ctx.approval === 'string' && /^[a-f0-9]{64}$/.test(ctx.approval),'HOSTED_APPROVAL_REQUIRED')
    await migrate(db)
    const saved = await find(ctx)
    if (saved) {
      check(saved.hash === a.hash && saved.invoice_digest === digest(a.invoice) &&
        saved.approval === ctx.approval,'HOSTED_ORIGINAL_REQUIRED')
      return observe(ctx)
    }
  }
  const {approval,before,invoiceDigest,expires} = await prepare(p,venue,a)
  check(await venue.rpc('get_payment',{payment_hash:a.hash}) === null,'HOSTED_HASH_ALREADY_USED')
  if (mode === 'plan') return {
    status:'planned',claim:p.claim,hash:a.hash,principal:String(principal),maxFee:String(maxFee),
    expires:new Date(expires),approval,
  }
  check(mode === 'send' && ctx.approval === approval,'HOSTED_APPROVAL_CHANGED')
  const reserved = await db.begin(async tx => {
    const [added] = await tx`INSERT INTO q_hosted_rebates(
      claim,hash,owner_digest,invoice_digest,approval,baseline,outpoint,expires,principal,max_fee,state)
      VALUES(${p.claim},${a.hash},${identity(p)},${invoiceDigest},${approval},
      ${JSON.stringify(before)}::text::jsonb,${before.outpoint},${new Date(expires)},${String(principal)},${String(maxFee)},'dispatching')
      ON CONFLICT DO NOTHING RETURNING claim`
    if (!added) return false
    await tx`INSERT INTO q_hosted_events(claim,event,proof) VALUES(${p.claim},'dispatching',
      ${JSON.stringify({ hash:a.hash,approval })}::text::jsonb)`
    return true
  })
  check(reserved,'HOSTED_RESERVED_CHECK_ORIGINAL')
  await identify(p,venue)
  check(expires > Date.now()+30_000,'HOSTED_INVOICE_EXPIRED')
  try {
    await venue.rpc('send_payment',dispatch(a))
  } catch {
    // A dropped reply can follow a successful send. Only the original hash may resolve it.
  }
  return observe(ctx)
}
