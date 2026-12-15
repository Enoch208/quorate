import { randomBytes } from 'node:crypto'
import type { CalendarDecision, CalendarReview, Command } from '../../lib/testnet.ts'
import { Problem } from './booking.ts'
import { apply } from './engine.ts'
import type { Inventory } from './inventory.ts'
import type { RecordGame } from './journal.ts'

export type Review = CalendarReview & { request: string; booking?: string }
export const validReference = (value: unknown): value is string =>
  typeof value === 'string' && value === value.trim() && /^[a-z0-9][a-z0-9 ._:/-]{2,79}$/i.test(value)

export function bookingReference(i: Inventory) {
  return i.review ? i.review.status === 'booked' ? i.review.booking : undefined : i.calendarReference
}

export function reviewView(i: Inventory, operator: boolean): CalendarReview | undefined {
  if (!i.review) return
  const { request, status, startedAt, observedAt } = i.review
  return { status, startedAt, observedAt, request: operator && status === 'checking' ? request : undefined }
}

export function validateDecision(input: unknown): asserts input is CalendarDecision {
  const data = input as CalendarDecision
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 4 ||
    data.attested !== true || typeof data.request !== 'string' || !/^[a-f0-9]{32}$/.test(data.request) ||
    !validReference(data.hold) || (data.booking !== null && !validReference(data.booking)))
    throw new Problem('Check the original calendar entry and its booking reference.')
}

export function beginReview(i: Inventory, now: number) {
  if (i.practice || i.status !== 'leased' || i.review || !i.fence || !i.calendarReference ||
    now >= Date.parse(i.expiresAt)) throw new Problem('Refresh the venue hold before checking the calendar.')
  i.review = { request: randomBytes(16).toString('hex'), startedAt: new Date(now).toISOString(), status: 'checking' }
}

export function resolveReview(
  g: RecordGame, actor: string, input: Extract<Command, { id: string }>, now: number,
) {
  const i = g.inventory
  if (actor !== 'V' || !i || i.practice || !i.fence || !i.calendarReference || i.status !== 'leased' ||
    i.review?.status !== 'checking' || input.action !== 'confirm' || !input.calendar || g.engine.state !== 'funded')
    throw new Problem('The venue must check the original calendar entry before taking another action.')
  const decision = input.calendar
  validateDecision(decision)
  if (decision.request !== i.review.request || decision.hold !== i.calendarReference)
    throw new Problem('The calendar request changed. Check the current reference and try again.')
  i.review.observedAt = new Date(now).toISOString()
  if (decision.booking === null) {
    i.review.status = 'declined'
    apply(g.engine, { type: 'reject' })
  } else {
    i.review.status = 'booked'
    i.review.booking = decision.booking
    apply(g.engine, { type: 'confirm' })
    i.status = 'booked'
    g.reference = decision.booking
  }
}
