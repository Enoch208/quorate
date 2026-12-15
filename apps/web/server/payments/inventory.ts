import type { Command, LiveGame, Slot, VenueCalendar } from '../../lib/testnet.ts'
import { Problem } from './booking.ts'
import { beginReview, bookingReference, resolveReview, type Review, reviewView, validReference } from './calendar.ts'
import { apply } from './engine.ts'
import type { RecordGame } from './journal.ts'

export { migrateInventory, persistInventory } from './inventory-store.ts'

export type InventoryConfig = VenueCalendar

export type Inventory = InventoryConfig & {
  status: 'pending' | 'leased' | 'booked' | 'released' | 'cancelled'
  expiresAt: string
  calendarReference?: string
  grantedAt?: string
  fence?: string
  amendments: number
  review?: Review
}

const collectionMargin = 60_000
const fail = () => new Problem('Check the venue resource, time zone and booking window.')

export function inventoryConfig(value: unknown, slot: Slot): InventoryConfig | undefined {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail()
  const { mode, practice, resource, timeZone, endsAt } = value as Record<string, unknown>
  if (
    mode !== 'operator' || typeof practice !== 'boolean' ||
    typeof resource !== 'string' || !/^[a-z0-9][a-z0-9 ._:/-]{0,79}$/i.test(resource.trim()) ||
    typeof timeZone !== 'string' || !/^(?:UTC|[a-zA-Z]+\/[a-zA-Z0-9_+/-]+)$/.test(timeZone) ||
    typeof endsAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(endsAt)
  ) throw fail()
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone })
  } catch {
    throw fail()
  }
  const end = Date.parse(endsAt)
  const start = Date.parse(slot.startsAt)
  if (
    !(end > start && start - Date.parse(slot.deadline) >= 2 * collectionMargin) ||
    new Date(end).toISOString().slice(0, 19) !== endsAt.slice(0, 19)
  ) throw fail()
  return { mode, practice, resource: resource.trim().replace(/ +/g, ' '), timeZone, endsAt: new Date(end).toISOString() }
}

export function initialInventory(config: InventoryConfig | undefined, slot: Slot): Inventory | undefined {
  if (!config) return
  const expiry = Math.min(Date.parse(slot.startsAt), Date.parse(slot.deadline) + 600_000)
  return { ...config, status: 'pending', expiresAt: new Date(expiry).toISOString(), amendments: 0 }
}

function canGrant(g: RecordGame, actor: string, now: number, online: boolean) {
  return actor === 'V' && online && g.inventory?.status === 'pending' && now < Date.parse(g.slot.deadline) &&
    g.engine.state === 'open' && g.engine.players.length === 0 && g.engine.legs.length === 0
}

export function canCollectInventory(g: RecordGame, now: number) {
  const i = g.inventory
  if (!i) return true
  if (!i.fence || !i.calendarReference || i.review?.status === 'checking' || g.engine.state === 'recovering') return false
  if (i.status === 'booked') return g.reference === bookingReference(i) && now < Date.parse(g.slot.startsAt)
  return i.status === 'leased' && now + collectionMargin < Date.parse(i.expiresAt)
}

function receiptsReady(g: RecordGame) {
  return g.inventory?.practice || g.engine.state !== 'funded' ||
    g.engine.legs.every(leg => leg.status === 'paid' || leg.status === 'released')
}

function confirmable(g: RecordGame, now: number) {
  const i = g.inventory
  if (!i?.fence || !i.calendarReference || now >= Date.parse(g.slot.startsAt)) return false
  if (g.engine.state === 'admission-funded') return i.status === 'booked' && g.reference === bookingReference(i)
  return g.engine.state === 'funded' && i.status === 'leased' && now < Date.parse(i.expiresAt)
}

export function inventoryView(g: RecordGame, actor: string, now: number, online: boolean, view: LiveGame): LiveGame {
  const i = g.inventory
  if (!i) return view
  const { mode, resource, timeZone, endsAt, practice, status, expiresAt, amendments } = i
  const active = canCollectInventory(g, now)
  const operator = actor === 'V'
  const checking = i.review?.status === 'checking'
  const hasSeat = g.engine.players.some(player => player.id === actor && player.basis > 0n)
  return {
    ...view,
    reference: operator || view.captain || hasSeat ? view.reference : null,
    inventory: {
      mode, resource, timeZone, endsAt, practice, status, expiresAt, amendments,
      review: reviewView(i, operator),
      canGrant: canGrant(g, actor, now, online),
      calendarReference: operator ? i.calendarReference : undefined,
    },
    canJoin: view.canJoin && active,
    canClose: view.canClose && active,
    canConfirm: !checking && !!receiptsReady(g) && view.canConfirm && confirmable(g, now),
    canReject: !checking && (view.canReject || (operator && g.engine.state === 'open')),
    warning: view.warning ?? (!checking && status === 'leased' && now >= Date.parse(expiresAt)
      ? 'The venue hold expired. Check your receipt for releases and refunds.'
      : null),
  }
}

export function inventoryCommand(
  g: RecordGame,
  actor: string,
  input: Extract<Command, { id: string }>,
  online: boolean,
  now: number,
) {
  const i = g.inventory
  if (i?.review?.status === 'checking' || 'calendar' in input) {
    resolveReview(g, actor, input, now)
    return true
  }
  if (!i) return false
  if (input.action === 'grant') {
    if (!canGrant(g, actor, now, online)) throw new Problem('Only the venue can reserve an available slot.')
    if (input.attested !== true || typeof input.calendarReference !== 'string' || !validReference(input.calendarReference.trim()))
      throw new Problem('Block the slot on your calendar and enter its booking reference.')
    i.calendarReference = input.calendarReference.trim()
    i.grantedAt = new Date(now).toISOString()
    i.status = 'leased'
    return true
  }
  if (input.action === 'reject' && g.engine.state === 'open') {
    if (actor !== 'V') throw new Problem('Only the venue can decline this request.')
    apply(g.engine, { type: 'cancel' })
    g.engine.state = 'rejected'
    return true
  }
  if (input.action === 'confirm') {
    if (actor !== 'V' || !online || !receiptsReady(g) || !confirmable(g, now) || !i.calendarReference)
      throw new Problem('Check the venue hold and verified payments before confirming.')
    if (!i.practice && i.status === 'leased') {
      beginReview(i, now)
      return true
    }
    apply(g.engine, { type: 'confirm' })
    if (i.status === 'booked') i.amendments++
    i.status = 'booked'
    g.reference = bookingReference(i) ?? null
    return true
  }
  return false
}

export function checkInventory(g: RecordGame, now: number) {
  const i = g.inventory
  if (!i || i.status === 'booked' || i.review?.status === 'checking') return
  const e = g.engine
  if (e.state === 'open' && !canCollectInventory(g, now)) {
    if (now >= Date.parse(g.slot.deadline) || e.players.length) apply(e, { type: 'cancel' })
  } else if (e.state === 'settling' && !canCollectInventory(g, now)) {
    e.state = 'recovering'
    apply(e, { type: 'sync' })
  } else if (e.state === 'funded' && !confirmable(g, now)) {
    apply(e, { type: 'reject' })
  }
}
