import { display, football, pitch, schedule, unit } from '@quorate/domain'
import type { Slot } from './testnet.ts'

export const regularTotal = display(pitch)
export const exactEightRates = schedule(pitch, [8])
export const exactShare = display(exactEightRates[0].share)
export const reducedPitch = 60n * unit
export const reducedTotal = display(reducedPitch)
export const reducedRates = schedule(reducedPitch, [football[0].size])
export const reducedShare = display(reducedRates[0].share)

export function priceSchedule(total: string) {
  if (total === regularTotal) return football
  if (total === reducedTotal) return reducedRates
  throw new RangeError('Check the venue price.')
}

export function validReduction(slot: Slot, now: number) {
  const r = slot.reduction
  if (!r || slot.total !== reducedTotal || r.prior !== regularTotal || slot.inventory?.mode !== 'operator' ||
    slot.inventory.practice !== false || r.previous === r.revision || typeof r.previous !== 'string' ||
    typeof r.revision !== 'string' || !/^[a-f0-9]{48}$/.test(r.previous) || !/^[a-f0-9]{48}$/.test(r.revision) ||
    typeof r.effectiveAt !== 'string') return false
  const time = Date.parse(r.effectiveAt)
  return time <= now && time < Date.parse(slot.deadline) && new Date(time).toISOString() === r.effectiveAt
}
