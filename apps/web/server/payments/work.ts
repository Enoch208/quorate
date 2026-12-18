import { randomUUID } from 'node:crypto'
import { validPrice } from './price.ts'
import { FiberError } from '../fiber/rpc.ts'
import { type Profile, requiresSignature } from './config.ts'
import { expireReplacements } from './engine-replacement.ts'
import { apply, type Leg } from './engine.ts'
import { approve, decision } from './interactive.ts'
import { canCollectInventory, checkInventory } from './inventory.ts'
import { type Attempt, check, decrypt, latest, type RecordGame, transfer, wrapInvoice } from './journal.ts'
import type { FiberPort, Observation } from './port.ts'

type Operation = 'invoice' | 'send' | 'approval' | 'observe' | 'settle' | 'cancel'
export type Job = { token: string; op: Operation; leg: Leg; a: Attempt; immediate: boolean }
type Result = { denied?: boolean; evidence?: Observation; address?: string; failure?: string; decision?: Awaited<ReturnType<typeof decision>> }
const final = (leg: Leg) => leg.status === 'released' || leg.status === 'paid'
const deviceReturn = (p: Profile, l: Leg) => p.device === true && requiresSignature(p, l.player) && l.kind !== 'hold'

export function expire(g: RecordGame, now: number) {
  if (g.inventory?.review?.status === 'checking') return
  expireReplacements(g.engine, now, Date.parse(g.slot.startsAt))
  const e = g.engine
  if (e.state === 'open' && now >= Date.parse(g.slot.deadline)) {
    for (const leg of e.legs) {
      if (leg.status === 'held' && !fresh(g, leg, now)) leg.status = 'unknown'
    }
    apply(e, { type: 'close' })
  }
  if (now >= Date.parse(g.slot.startsAt) && !e.expired) {
    if (e.batch) e.state = 'recovering'
    apply(e, { type: 'expire' })
  }
}

export function fresh(g: RecordGame, l: Leg, now: number) {
  const a = latest(g, l)
  const age = now - (a?.verified ?? 0)
  return age < 60_000 && (a?.evidence?.marginMs ?? 0) > 360_000 + age
}

function select(g: RecordGame, leg: Leg, a: Attempt, now: number): Operation {
  if (a.stage === 'planned' || a.stage === 'invoice') {
    a.stage = 'invoice'
    return 'invoice'
  }
  if (
    leg.decision === 'cancel' &&
    a.stage !== 'settle' &&
    (a.stage !== 'cancel' || a.evidence?.receiver === 'Received' || a.evidence?.receiver === 'Open')
  ) {
    a.stage = 'cancel'
    return 'cancel'
  }
  if (a.stage === 'prepared') {
    if (a.approval) return 'approval'
    a.stage = 'sent'
    a.sent = true
    // Persisted before the RPC. Only newly journalled sends can prove they
    // never showed activity before an interruption.
    a.unobserved = true
    leg.status = 'pending'
    return 'send'
  }
  if (
    leg.decision === 'settle' &&
    (leg.kind !== 'hold' || canCollectInventory(g, now)) &&
    leg.status === 'held' &&
    fresh(g, leg, now) &&
    (a.stage === 'sent' || (a.stage === 'settle' && a.evidence?.receiver === 'Received'))
  ) {
    leg.dispatched = true
    a.stage = 'settle'
    return 'settle'
  }
  return 'observe'
}

export function reserve(g: RecordGame, p: Profile, now: number): Job | null {
  if (!validPrice(p, g, now)) throw new Error('Payment terms do not match the venue price.')
  if (g.lease && g.lease.until > now) return null
  delete g.lease
  checkInventory(g, now)
  expire(g, now)
  const ready: { leg: Leg; a: Attempt }[] = []
  const reserving = new Set<string>()
  for (const leg of g.engine.legs) {
    if (final(leg)) continue
    const a = latest(g, leg)
    if (!a) continue
    check(p, g, leg, a)
    if (leg.kind === 'hold' && leg.decision === 'hold' && leg.status !== 'held') {
      if (leg.status === 'new' && reserving.has(leg.player)) continue
      reserving.add(leg.player)
    }
    if (leg.decision === 'cancel' && (a.stage === 'planned' || a.stage === 'invoice')) {
      leg.status = 'released'
      a.stage = 'done'
      apply(g.engine, { type: 'sync' })
      continue
    }
    const deciding = !deviceReturn(p, leg) && (
      (leg.decision === 'cancel' && a.stage !== 'cancel') ||
      (leg.decision === 'settle' && leg.status === 'held' && a.stage === 'sent' && fresh(g, leg, now)))
    if (a.next <= now || deciding) ready.push({ leg, a })
  }
  const item = ready.sort((a, b) => (a.a.checked ?? 0) - (b.a.checked ?? 0))[0]
  if (!item) return null
  const { leg, a } = item
  const immediate = deviceReturn(p, leg)
  const op = immediate && a.sent ? 'observe' : select(g, leg, a, now)
  const token = randomUUID()
  g.lease = { token, until: now + 60_000 }
  a.checked = now
  return { token, op, leg, a, immediate }
}

export async function dispatch(port: FiberPort, p: Profile, job: Job, authorise?: () => Promise<void>): Promise<Result> {
  const { leg, a, op } = job
  const t = transfer(leg, a)
  try {
    if (job.immediate !== deviceReturn(p, leg) || (job.immediate && (op === 'cancel' || op === 'settle')))
      throw new FiberError('FIBER_DEVICE_REFUND')
    if (op === 'invoice') {
      if (p.device && requiresSignature(p, t.from)) {
        if (t.to !== 'V' || leg.kind !== 'hold' || !p.walletOrigin || !p.phoneOrigin || !port.offer ||
          a.approval?.status !== 'pending' || a.approval.until <= Date.now()) throw new FiberError('SIGNER_REQUIRED')
        return { address: wrapInvoice(p.key, t.hash, await port.offer(t)) }
      }
      await port.ready(t.from, t.to, t.amount)
      const preimage = job.immediate ? decrypt(p.key, `secret/${t.hash}`, a.secret) : undefined
      return { address: wrapInvoice(p.key, t.hash, await port.invoice(t, preimage)) }
    }
    if (op === 'approval') {
      const status = await decision(p, a, t.from)
      return { decision: status, evidence: status === 'approved' ? await port.observe(t) : undefined }
    }
    if (op === 'send') {
      if (requiresSignature(p, t.from) || (p.independent && !job.immediate)) throw new FiberError('SIGNER_REQUIRED')
      if (!a.address) throw new Error('Missing invoice')
      if (p.standing?.actor === t.from && !authorise) throw new FiberError('STANDING_REQUIRED')
      await port.send(t, decrypt(p.key, `invoice/${t.hash}`, a.address), authorise)
    }
    if (op === 'cancel') await port.cancel(t)
    if (op === 'settle') await port.settle(t, decrypt(p.key, `secret/${t.hash}`, a.secret))
    return { evidence: await port.observe(t) }
  } catch (error) {
    return { failure: error instanceof FiberError ? error.code : 'WALLET_UNAVAILABLE' }
  }
}

export function finish(g: RecordGame, job: Job, result: Result, now: number) {
  if (g.lease?.token !== job.token) return
  delete g.lease
  const leg = g.engine.legs.find(l => l.id === job.leg.id)
  const a = leg && latest(g, leg)
  if (!leg || !a || a.hash !== job.a.hash) throw new Error('Stale payment result')
  const ev = result.evidence
  a.failure = result.failure
  if (result.denied && job.op === 'send' && !leg.dispatched) {
    leg.decision = 'cancel'
    a.sent = false
    delete a.unobserved
  }
  if (ev && (['Created', 'Inflight', 'Success', 'Failed'].includes(ev.sender) ||
    ['Received', 'Paid'].includes(ev.receiver))) delete a.unobserved
  if (result.address) {
    a.address = result.address
    a.stage = 'prepared'
    if (a.approval) {
      a.approval.until = Math.min(a.approval.until, (a.checked ?? now) + 595000)
      leg.status = 'pending'
    }
    delete a.issue
    a.next = 0
    return
  }
  if (result.decision) {
    approve(g, leg, a, result.decision, now)
    if (result.decision !== 'approved') return
  }
  if (ev && ev.status !== 'unknown') {
    a.evidence = ev
    a.verified = now
    delete a.issue
    leg.status = ev.status === 'open' ? 'unknown' : job.immediate && ev.status === 'held' ? 'pending' : ev.status
    if (ev.status === 'open') {
      a.issue = 'The wallet has not confirmed sending. Checking the original payment before any further action.'
    }
    if (!job.immediate && ev.sender === 'Failed' && ev.receiver === 'Open' && !leg.dispatched) {
      if (leg.decision === 'settle' && leg.kind === 'hold') g.engine.state = 'recovering'
      leg.decision = 'cancel'
    }
    if (!job.immediate && ev.status === 'held' && !fresh(g, leg, now) && !leg.dispatched) {
      if (leg.kind !== 'hold' || leg.decision === 'hold') leg.decision = 'cancel'
      else g.engine.state = 'recovering'
    }
    if (final(leg)) a.stage = 'done'
    const delay = leg.status === 'pending' ? 500 : 1500
    a.next = now + (leg.status === 'held' && leg.decision === 'hold' ? 12000 : delay)
  } else if (
    ev?.sender === 'Missing' &&
    ['Cancelled', 'Expired'].includes(ev.receiver) &&
    !leg.verified && !leg.dispatched &&
    ((a.stage === 'cancel' && !a.sent) ||
      (a.sent && a.unobserved && ev.inactive && (a.stage === 'sent' || a.stage === 'cancel')))
  ) {
    a.stage = 'done'
    leg.status = 'released'
    a.evidence = ev
    a.verified = now
    delete a.issue
  } else {
    if (a.stage !== 'invoice') leg.status = 'unknown'
    a.failure ??= 'INCONCLUSIVE_WALLET_EVIDENCE'
    a.issue =
      a.stage === 'invoice'
        ? 'Waiting for wallet availability and channel liquidity.'
        : 'Waiting for both wallets to verify the original payment.'
    a.next = now + 5000
  }
  apply(g.engine, { type: 'sync' })
}
