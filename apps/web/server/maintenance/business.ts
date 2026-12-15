import { display, football, pitch } from '@quorate/domain'
import { digest, players } from '../payments/config.ts'
import { check, encode, latest, type RecordGame, transfer } from '../payments/journal.ts'
import { authorise, type Context, now, requireSafe, type Scenario } from './authority.ts'
import type { Tx } from './schema.ts'

type Posting = {
  leg: string
  hash: string
  payer: string
  recipient: string
  principal: string
  observed: Date
}

export const terminal = (g: RecordGame, time: number, rehearsal = false) => !g.lease && (
  ['rejected','cancelled','unfilled'].includes(g.engine.state) ||
  (g.engine.state === 'booked' && g.engine.expired &&
    (time >= Date.parse(g.slot.startsAt) || (rehearsal && g.inventory?.practice)))
) && !g.engine.batch && !g.engine.replacement && !g.engine.players.some(p => p.active) &&
  g.engine.legs.every(l => l.status === 'paid' || (l.kind === 'hold' && l.status === 'released'))

export function plan(ctx: Context, g: RecordGame, scenario: Scenario, rows: Posting[]) {
  const m = authorise(ctx)
  const e = g.engine
  const empty = scenario === 'A0'
  const growth = scenario === 'B' || scenario === 'C'
  const roster = players.slice(0, empty ? 9 : 10)
  const share = football[0].share
  const seat = football[2].share
  requireSafe(m.scenarios.includes(scenario) && g.pool === m.pool && g.slot.total === display(pitch) &&
    g.inventory?.resource === m.resource && g.inventory.practice && g.owner === 'P01' &&
    terminal(g, now(ctx), !!m.rehearsal) && !e.combine && !e.transfers?.length &&
    (empty ? e.state === 'unfilled' && g.inventory.status === 'released' :
      e.state === 'booked' && g.reference && g.reference === g.inventory.calendarReference && g.inventory.status === 'booked') &&
    e.players.length === roster.length && e.legs.every(l => roster.includes(l.player)) &&
    new Set(g.attempts.map(a => a.hash)).size === g.attempts.length &&
    new Set(rows.map(row => row.hash)).size === rows.length && rows.length === e.legs.filter(l => l.status === 'paid').length,
  'UNAPPROVED_RESULT')
  let controlled = 0n
  let excluded = 0n
  let returned = 0n
  let gross = 0n
  let released = 0n
  const targets: { actor: string; destination: string; amount: string }[] = []
  const proofs = []
  for (const [i, actor] of roster.entries()) {
    const player = e.players.find(p => p.id === actor)
    const early = growth && i < 8
    const limit = early || (!growth && i < 7) ? seat : share
    requireSafe(player && player.limit === limit && player.basis === (empty ? 0n : share), 'ROSTER_MISMATCH')
    let paid = 0n
    let back = 0n
    let reserved = 0n
    for (const leg of e.legs.filter(item => item.player === actor)) {
      const a = latest(g, leg)
      requireSafe(a?.verified && a.stage === 'done' && a.sent && a.evidence?.fee === 0n &&
        (!a.approval || a.approval.status === 'approved'), 'UNVERIFIED_ATTEMPT')
      check(ctx.p, g, leg, a)
      const ev = a.evidence
      const entry = rows.find(row => row.leg === leg.id)
      if (leg.kind === 'hold') reserved += leg.amount
      if (leg.status === 'released') {
        requireSafe(!entry && leg.verified && leg.decision === 'cancel' && ev.status === 'released' &&
          ev.sender === 'Failed' && ['Cancelled','Expired'].includes(ev.receiver), 'UNVERIFIED_RELEASE')
        released += leg.amount
      } else {
        const t = transfer(leg, a)
        requireSafe(leg.status === 'paid' && leg.decision === 'settle' && ev.status === 'paid' &&
          ev.sender === 'Success' && ev.receiver === 'Paid' && entry && entry.payer === t.from &&
          entry.recipient === t.to && entry.hash === t.hash && entry.principal === String(t.amount) &&
          entry.observed.getTime() === a.verified, 'UNVERIFIED_POSTING')
        if (leg.kind === 'hold') paid += t.amount
        else {
          requireSafe(leg.kind === 'refund' && early, 'UNEXPECTED_RETURN')
          back += t.amount
        }
      }
      proofs.push({ line: leg.id, hash: a.hash, kind: leg.kind, principal: String(leg.amount),
        sender: ev.sender, receiver: ev.receiver, fee: '0', observed: new Date(a.verified).toISOString() })
    }
    requireSafe(reserved === limit && paid === (empty ? 0n : early ? seat : share) &&
      back === (early ? seat - share : 0n) && back <= paid, 'AMOUNT_MISMATCH')
    gross += paid
    returned += back
    if (actor === m.independent) excluded += paid - back
    else if (paid > back) {
      const destination = m.channels.find(channel => channel.actor === actor)?.key
      requireSafe(destination && destination === ctx.p.nodes[actor].key, 'DESTINATION_CHANGED')
      targets.push({ actor, destination, amount: String(paid - back) })
      controlled += paid - back
    }
  }
  requireSafe(gross - returned === (empty ? 0n : pitch) && controlled + excluded === gross - returned &&
    controlled <= pitch && excluded === (m.independent ? share : 0n), 'IMBALANCE')
  const receipt = encode({
    game: g.id, scenario, reference: g.reference, proofs, gross: String(gross), returned: String(returned),
    released: String(released), excluded: String(excluded), controlled: String(controlled), net: String(gross - returned),
  })
  return { receipt, controlled, targets, source: digest(encode([g, rows, receipt])) }
}

export async function sealedPlan(tx: Tx, ctx: Context, g: RecordGame, scenario: Scenario) {
  const rows = await tx<Posting[]>`SELECT leg,hash,payer,recipient,principal::text,observed
    FROM q_payments WHERE game=${g.id} ORDER BY leg`
  const [slot] = await tx`SELECT status,resource,calendar_reference,fence,price,roster FROM q_venue_slots WHERE game=${g.id}`
  if (g.engine.state === 'cancelled' && g.inventory?.practice && g.inventory.status === 'released' &&
    (!slot || slot.status === 'released') && !rows.length && terminal(g,now(ctx))) {
    const proofs = []
    for (const leg of g.engine.legs) {
      const a = latest(g,leg)
      requireSafe(a && a.stage === 'done' && leg.kind === 'hold' && leg.status === 'released', 'UNRESOLVED_HOLD')
      check(ctx.p,g,leg,a)
      const ev = a.evidence
      if (leg.verified || a.sent) requireSafe(a.verified && ev && ev.fee === 0n &&
        ((ev.sender === 'Failed' && ev.status === 'released' && ['Expired','Cancelled'].includes(ev.receiver)) ||
          (!leg.verified && a.unobserved && ev.inactive)), 'UNVERIFIED_RELEASE')
      proofs.push({ line: leg.id, hash: a.hash, state: leg.verified ? 'released' : 'no-charge',
        sender: ev?.sender, receiver: ev?.receiver, observed: a.verified })
    }
    const receipt = encode({ game: g.id, scenario, state: 'cancelled', proofs, controlled: '0', net: '0' })
    return { receipt, controlled: 0n, targets: [], source: digest(encode([g,rows,receipt])) }
  }
  requireSafe(slot && slot.status === g.inventory?.status && slot.calendar_reference === g.inventory?.calendarReference &&
    slot.resource === `practice/${g.inventory?.resource.toLowerCase()}` && String(slot.fence) === g.inventory?.fence &&
    slot.price === g.slot.total && slot.roster === (scenario === 'A0' ? 0 : 10), 'INVENTORY_MISMATCH')
  return plan(ctx, g, scenario, rows)
}
