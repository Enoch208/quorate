import { randomBytes } from 'node:crypto'
import { display } from '@quorate/domain'
import { sealReduction, validPrice } from './price.ts'
import { exactCollections, sealExact } from './exact.ts'
import { rates } from './engine-model.ts'
import type { Command, LiveGame, Proof } from '../../lib/testnet.ts'
import type { Profile } from './config.ts'
import { apply, createEngine, type Leg, projection } from './engine.ts'
import { changeReplacement, replacementView } from './engine-replacement.ts'
import { canCollectInventory, initialInventory, inventoryCommand, inventoryView } from './inventory.ts'
import { check, grant, latest, type RecordGame } from './journal.ts'
import { fresh } from './work.ts'
import { guardCombine, recordRecovery } from './combine.ts'

export class Problem extends Error {}
export class GameChanged extends Problem {}
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{48}$/.test(id)
export function createGame(p: Profile, owner: string): RecordGame {
  if (!p.slot) throw new Problem('Ask the venue to offer a slot first.')
  const g: RecordGame = {
    id: randomBytes(24).toString('hex'),
    owner,
    pool: p.pool,
    slot: p.slot,
    inventory: initialInventory(p.inventory, p.slot),
    version: 1,
    reference: null,
    engine: createEngine(),
    attempts: [],
  }
  if (p.slot.exactEight) {
    g.engine.exactEight = true
    g.priceSeal = sealExact(p, g)
  }
  if (p.slot.reduction && p.operatorDesk && !p.practiceDigest) {
    g.engine.reduced = true
    g.priceSeal = sealReduction(p, p.slot)
  }
  if (!validPrice(p, g)) throw new Problem('Check the venue price before publishing.')
  return g
}
function claimable(g: RecordGame, l: Leg, actor: string) {
  return l.player === actor && l.kind !== 'hold' && ((l.status === 'new' && !latest(g, l)) || l.status === 'released')
}

function verifiedReplacement(g: RecordGame, p?: Profile) {
  const { replacement, players, legs } = g.engine
  if (!replacement) return true
  const { offer, basis } = replacement
  if (!offer?.accepted) return false
  const substitute = players.find(player => player.id === offer.candidate)
  const leg = legs.find(l => l.id === substitute?.holds[0])
  if (!leg || leg.player !== offer.candidate || leg.kind !== 'hold' || leg.amount !== basis ||
    leg.status !== 'paid' || leg.decision !== 'settle' || leg.allocated) return false
  const attempt = latest(g, leg)
  if (!attempt?.verified || !attempt.sent || attempt.evidence?.status !== 'paid' || attempt.evidence.fee !== 0n ||
    attempt.evidence.sender !== 'Success' || attempt.evidence.receiver !== 'Paid' ||
    (attempt.approval && attempt.approval.status !== 'approved')) return false
  if (p) check(p, g, leg, attempt)
  return true
}

function proof(g: RecordGame, leg: Leg): Proof {
  const a = latest(g, leg)
  const status = {
    new: a ? 'Preparing invoice' : 'Refund due',
    paid: leg.kind === 'hold' ? 'Paid' : 'Received',
    pending: 'In progress',
    held: leg.decision === 'cancel' ? 'Release pending' : 'Held',
    unknown: 'Checking payment',
    released: leg.kind === 'hold' ? (leg.verified ? 'Released' : 'No charge') : 'Refund due',
  }[leg.status]
  return {
    kind: leg.kind,
    replacement: leg.replacement,
    amount: display(leg.amount),
    status,
    hash: a?.address ? a.hash : null,
    fee: a?.evidence ? display(a.evidence.fee) : null,
    verifiedAt: a?.verified ? new Date(a.verified).toISOString() : null,
    sender: a?.evidence?.sender ?? null,
    receiver: a?.evidence?.receiver ?? null,
  }
}

export function render(g: RecordGame, actor: string, now: number, online: boolean): LiveGame {
  const e = g.engine
  const me = projection(e, actor)
  const captain = g.owner === actor
  const venue = actor === 'V'
  const before = now < Date.parse(g.slot.startsAt)
  const open = e.state === 'open'
  const within = before && (!open || now < Date.parse(g.slot.deadline))
  const visible = e.legs.filter(l => venue || actor === l.player)
  const issue = visible.map(l => latest(g, l)?.issue).find(Boolean)
  const total = (filter: (l: Leg) => boolean) => display(e.legs.filter(filter).reduce((n, l) => n + l.amount, 0n))
  const stale = e.legs.some(l => l.status === 'held' && l.decision === 'hold' && !fresh(g, l, now))
  return inventoryView(g, actor, now, online, {
    ...g.slot,
    replacement: e.exactEight ? undefined : replacementView(e, actor, now, Date.parse(g.slot.startsAt), online && canCollectInventory(g, now)),
    inventory: undefined,
    ...me,
    id: g.id,
    version: g.version,
    state: e.state,
    captain,
    reference: e.state === 'cancelled' ? null : g.reference,
    limit: me.limit === null ? null : display(me.limit),
    price: me.price === null ? null : display(me.price),
    nextPrice: me.nextPrice === null ? null : display(me.nextPrice),
    canJoin: online && !venue && me.canJoin && within && (!open || Date.parse(g.slot.deadline) - now < 7200000),
    canLeave: !venue && me.canLeave && within,
    canCancel: me.canCancel && (open ? captain && within : venue && before),
    canClose: online && me.canClose && captain && within && !stale,
    canClaim: online && visible.some(l => claimable(g, l, actor)),
    canConfirm: online && before && venue && me.canConfirm && verifiedReplacement(g) && exactCollections(g),
    canReject: venue && me.canReject,
    held: display(me.held),
    paid: display(me.paid),
    released: display(me.released),
    owed: display(me.owed),
    received: display(me.received),
    totals: {
      paid: total(l => l.kind === 'hold' && l.status === 'paid'),
      owed: total(l => l.kind !== 'hold' && l.status !== 'paid'),
      received: total(l => l.kind !== 'hold' && l.status === 'paid'),
    },
    proofs: visible.map(l => proof(g, l)),
    warning:
      issue ??
      (stale
        ? 'A wallet needs a fresh check before the game can close.'
        : open && Date.parse(g.slot.deadline) - now >= 7200000
          ? 'Joining opens two hours before the deadline to protect the payment window.'
          : null),
  })
}

export function command(
  p: Profile,
  g: RecordGame,
  actor: string,
  input: Extract<Command, { id: string }>,
  online: boolean,
) {
  if (input.version !== g.version) throw new GameChanged('The game changed. Check the new details before continuing.')
  if (!validPrice(p, g) || (g.engine.reduced && 'weeklyVersion' in input && input.weeklyVersion !== undefined))
    throw new Problem('Check the venue price and approve this invitation separately.')
  guardCombine(g, actor, input)
  if (g.engine.exactEight && (('weeklyVersion' in input && input.weeklyVersion !== undefined) ||
    !['grant','join','leave','close','cancel','confirm','reject','claim'].includes(input.action) ||
    (input.action === 'confirm' && !exactCollections(g, p))))
    throw new Problem('This booking requires eight individually verified shares at the fixed price.')
  if (input.action === 'confirm' && !verifiedReplacement(g, p))
    throw new Problem('Wait for both wallets to verify the replacement payment.')
  if (inventoryCommand(g, actor, input, online, Date.now())) {
    if (input.action === 'confirm' && g.engine.state === 'booked') recordRecovery(g)
    return
  }
  if (input.action === 'grant') throw new Problem('Venue access is unavailable.')
  const action = input.action
  const now = Date.now()
  if (action === 'requestReplacement' || action === 'keepPlace' || action === 'waitForSeat' ||
    action === 'leaveWaitlist' || action === 'acceptReplacement' || action === 'declineReplacement') {
    if (!Object.hasOwn(p.nodes, actor) || actor === 'V' || !changeReplacement(
      g.engine, actor, input, now, Date.parse(g.slot.startsAt), online && canCollectInventory(g, now),
    )) throw new Problem('Check the current seat, price and offer deadline before continuing.')
    if (action === 'acceptReplacement') grantHolds(p, g)
    return
  }
  const v = render(g, actor, now, online)
  const allowed = {
    join: v.canJoin,
    leave: v.canLeave,
    close: v.canClose,
    cancel: v.canCancel,
    confirm: v.canConfirm,
    reject: v.canReject,
    claim: v.canClaim,
  }
  if (!Object.hasOwn(allowed, action) || !allowed[action])
    throw new Problem('This action is unavailable for your role or booking.')
  if (action === 'claim') {
    for (const leg of g.engine.legs.filter(l => claimable(g, l, actor))) {
      leg.status = 'new'
      leg.decision = 'settle'
      leg.dispatched = false
      grant(p, g, leg)
    }
    return
  }
  if (action === 'join') {
    const rate = rates(g.engine).find(r => display(r.share) === input.limit)
    if (!rate) throw new Problem('Choose a listed limit.')
    apply(g.engine, { type: 'join', player: actor, limit: rate.share })
  } else if (action === 'leave') apply(g.engine, { type: 'leave', player: actor })
  else apply(g.engine, { type: action })
  if (action === 'confirm' && !g.inventory && !g.reference) g.reference = `Q-${randomBytes(8).toString('hex').toUpperCase()}`
  grantHolds(p, g)
}

function grantHolds(p: Profile, g: RecordGame) {
  for (const l of g.engine.legs) {
    if (l.kind === 'hold' && !latest(g, l)) grant(p, g, l)
  }
}
