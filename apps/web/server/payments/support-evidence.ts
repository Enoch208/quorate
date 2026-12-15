import { display } from '@quorate/domain'
import type { Evidence, Issue, Reply, SupportCase, Update } from '../../lib/support.ts'
import type { Leg } from './engine-model.ts'
import { latest, type RecordGame, transfer } from './journal.ts'

export type Payment = {
  game: string
  leg: string
  hash: string
  payer: string
  recipient: string
  principal: string
  observed: Date
}

function status(g: RecordGame, leg: Leg, posting?: Payment): Evidence['state'] {
  const a = latest(g, leg)
  const e = a?.evidence
  if (leg.status === 'paid' || posting) {
    if (!posting || leg.status !== 'paid' || !a?.verified || !a.sent || a.stage !== 'done' ||
      (a.approval && a.approval.status !== 'approved') || e?.status !== 'paid' ||
      e.sender !== 'Success' || e.receiver !== 'Paid' || e.fee !== 0n) return 'Checking'
    const t = transfer(leg, a)
    if (posting.game !== g.id || posting.leg !== leg.id || posting.hash !== t.hash ||
      posting.principal !== String(t.amount) || posting.payer !== t.from || posting.recipient !== t.to ||
      posting.observed.getTime() !== a.verified) return 'Checking'
    return leg.kind === 'hold' ? 'Paid' : 'Received'
  }
  if (leg.kind !== 'hold') return (leg.status === 'new' && !a) || leg.status === 'released' ? 'Refund due' : 'Checking'
  if (leg.status === 'held' && a?.verified && e?.status === 'held')
    return leg.decision === 'cancel' ? 'Release pending' : 'Held'
  if (leg.status === 'released') {
    if (!leg.verified && (!a?.sent || (a.unobserved && e?.inactive && a.stage === 'done'))) return 'No charge'
    if (leg.verified && a?.verified && a.stage === 'done' && e?.status === 'released' &&
      e.sender === 'Failed' && (e.receiver === 'Cancelled' || e.receiver === 'Expired')) return 'Released'
  }
  return 'Checking'
}

export function evidence(g: RecordGame, leg: Leg, payments: Payment[]): Evidence {
  const a = latest(g, leg)
  const posting = payments.find(row => row.game === g.id && row.leg === leg.id)
  const state = status(g, leg, posting)
  const verified = state === 'Paid' || state === 'Received'
  return {
    line: leg.id,
    kind: leg.kind === 'hold' ? 'Hold' : leg.replacement ? 'Replacement refund' : leg.kind === 'refund' ? 'Refund' : 'Reimbursement',
    amount: display(leg.amount), state,
    booking: g.engine.state, calendar: g.inventory?.status ?? 'Internal test',
    checkedAt: a?.verified ? new Date(a.verified).toISOString() : undefined,
    payment: a?.address ? a.hash.slice(0, 14) : undefined,
    fee: verified && a?.evidence ? display(a.evidence.fee) : undefined,
    approval: a?.approval?.status,
  }
}

export function redact(line: Evidence, venue: boolean): Evidence {
  if (!venue || line.kind !== 'Hold' || line.state === 'Paid') return line
  const copy = { ...line }
  delete copy.amount
  return copy
}

export function stage(update: Update): SupportCase['status'] {
  if (update === 'returned' || update === 'released') return 'Closed'
  if (update === 'claim') return 'Action requested'
  if (update === 'venue') return 'Venue follow-up'
  return update === 'opened' ? 'Submitted' : 'In review'
}

export function actions(update: Update, issue: Issue, line: Evidence): Reply[] {
  if (stage(update) === 'Closed') return []
  const available: Reply[] = []
  if (update === 'opened' || update === 'appealed') available.push('reviewing')
  if (update !== 'venue') available.push('venue')
  if (line.state === 'Refund due') available.push('claim')
  if (line.state === 'Paid' && update !== 'venue') available.push('collected')
  if (issue === 'missing' || issue === 'cancelled') {
    if (line.state === 'Received') available.push('returned')
    if (line.state === 'Released') available.push('released')
  }
  return available.filter(reply => reply !== update)
}
