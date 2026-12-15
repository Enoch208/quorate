import { createHmac } from 'node:crypto'
import { reducedRates, regularTotal, validReduction } from '../../lib/price.ts'
import type { Slot } from '../../lib/testnet.ts'
import type { Profile } from './config.ts'
import type { RecordGame } from './journal.ts'
import { validExact } from './exact.ts'

export function sealReduction(p: Profile, slot: Slot) {
  const { venue, startsAt, deadline, inventory, reduction, total } = slot
  if (!p.operatorDesk || p.practiceDigest || !inventory || !reduction) throw new Error('Missing operator approval.')
  const terms = ['quorate.reduction.v1', p.pool, 'V', p.nodes.V.key, 'test CKB', venue, startsAt, deadline,
    inventory.mode, inventory.resource, inventory.timeZone, inventory.endsAt, inventory.practice,
    reduction.previous, reduction.revision, reduction.prior, reduction.effectiveAt, total, reducedRates[0].size]
  return createHmac('sha256', p.key).update(JSON.stringify(terms)).digest('hex')
}

export function validPrice(p: Profile, g: RecordGame, now = Date.now()) {
  const { engine, slot, inventory } = g
  if (p.slot?.exactEight || engine.exactEight || slot.exactEight) return validExact(p, g)
  if (!slot.reduction) return slot.total === regularTotal && !engine.reduced && !g.priceSeal &&
    !engine.legs.some(leg => leg.kind === 'hold' && leg.amount === reducedRates[0].share)
  if (!p.operatorDesk || p.practiceDigest || p.standing || g.standing || g.pool !== p.pool || !validReduction(slot, now) || !engine.reduced ||
    engine.combine || inventory?.practice !== false || inventory.resource !== slot.inventory?.resource ||
    inventory.endsAt !== slot.inventory?.endsAt || inventory.timeZone !== slot.inventory?.timeZone ||
    g.priceSeal !== sealReduction(p, slot)) return false
  const { share, size } = reducedRates[0]
  if (engine.batch && (engine.batch.share !== share ||
    (engine.batch.late ? !engine.replacement?.offer?.accepted : engine.players.filter(player => player.active).length !== size)))
    return false
  if (engine.replacement && engine.replacement.basis !== share) return false
  return engine.players.every(player => player.limit === share && (player.basis === 0n || player.basis === share) &&
      player.holds.length === 1) && engine.legs.every(leg => leg.amount === share)
}
