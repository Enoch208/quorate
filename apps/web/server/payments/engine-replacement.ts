import { display } from '@quorate/domain'
import type { ReplacementCommand, ReplacementView } from '../../lib/replacement.ts'
import { add, type Engine, type Player, rates, seats, terminal } from './engine-model.ts'

const claimWindow = 5 * 60_000

export function closeReplacements(engine: Engine) {
  delete engine.waitlist
  if (!engine.replacement?.offer?.accepted) delete engine.replacement
}

export function expireReplacements(engine: Engine, now: number, kickoff: number) {
  const request = engine.replacement
  const offer = request?.offer
  const deadline = Math.min(kickoff, request?.deadline ?? kickoff)
  if (engine.expired || engine.state === 'cancelled' || now >= deadline) {
    closeReplacements(engine)
    return
  }
  if (!request || offer?.accepted || engine.state !== 'booked') return
  if (offer && now >= offer.until) {
    engine.waitlist = engine.waitlist?.filter(id => id !== offer.candidate)
    delete request.offer
  }
  const candidate = engine.waitlist?.[0]
  if (candidate && !request.offer) request.offer = { candidate, until: Math.min(now + claimWindow, deadline) }
}

function eligible(engine: Engine, actor: string) {
  return actor !== 'V' && !engine.players.some(p => p.id === actor && (p.active || p.basis > 0n))
    && !engine.legs.some(l => l.player === actor && l.kind === 'hold' && !terminal(l))
}

export function replacementView(
  engine: Engine, actor: string, now: number, kickoff: number, online: boolean,
): ReplacementView | undefined {
  const previous = engine.transfers?.findLast(item => item.from === actor)
  const holder = seats(engine).find(p => p.id === actor)
  const current = engine.replacement
  const offer = current?.offer
  const available = engine.state === 'booked' && !engine.expired && now < kickoff
  const index = engine.waitlist?.indexOf(actor) ?? -1
  const candidate = offer?.candidate === actor
  const owner = current?.owner === actor
  const former = previous && !holder && !candidate && index < 0
  const canWait = available && index < 0 && eligible(engine, actor)
  const canRequest = available && !current && Boolean(holder)
  const canKeep = available && owner && !offer?.accepted
  const deciding = available && candidate && !offer.accepted && offer.until > now
  const phase = former ? 'transferred' : offer?.accepted ?
    engine.state === 'recovering' ? 'recovering' : engine.state === 'admission-funded' ? 'funded' : 'funding'
    : offer ? 'offered' : current || index >= 0 ? 'waiting' : 'available'
  const role = actor === 'V' ? 'venue' : holder ? 'holder' : candidate ? 'substitute' :
    index >= 0 ? 'queue' : former ? 'former' : 'candidate'
  if (role === 'venue' && !current) return
  if (role === 'holder' && !owner && !canRequest) return
  if (role === 'candidate' && !canWait) return
  const basis = former ? previous.basis : current?.basis ?? holder?.basis ?? seats(engine)[0]?.basis
  if (!basis || !rates(engine).some(rate => rate.share === basis)) return
  return {
    role, phase, price: display(basis), deadline: new Date(kickoff).toISOString(),
    until: offer && !offer.accepted && (candidate || owner || actor === 'V') ? new Date(offer.until).toISOString() : undefined,
    position: index < 0 || candidate ? undefined : index + 1,
    canRequest: online && canRequest, canKeep, canWait: online && canWait,
    canWithdraw: !engine.expired && now < kickoff && index >= 0 && !candidate,
    canAccept: online && deciding, canDecline: deciding,
  }
}

function admit(engine: Engine, actor: string) {
  const request = engine.replacement
  const offer = request?.offer
  if (!request || !offer || offer.candidate !== actor || offer.accepted || !eligible(engine, actor)) {
    throw new Error('The replacement offer has changed.')
  }
  const limit = request.basis
  engine.players = engine.players.filter(player => player.id !== actor)
  engine.players.push({ id: actor, limit, active: true, basis: 0n, holds: [add(engine, actor, 'hold', limit)] })
  offer.accepted = true
  engine.batch = { late: true, share: limit }
  engine.state = 'admitting'
}

export function changeReplacement(
  engine: Engine, actor: string, input: ReplacementCommand, now: number, kickoff: number, online: boolean,
) {
  const view = replacementView(engine, actor, now, kickoff, online)
  if (!view) return false
  switch (input.action) {
    case 'requestReplacement': {
      const player = seats(engine).find(p => p.id === actor)
      if (!view.canRequest || !player) return false
      engine.replacement = { owner: actor, basis: player.basis, deadline: kickoff }
      break
    }
    case 'keepPlace':
      if (!view.canKeep) return false
      delete engine.replacement
      break
    case 'waitForSeat':
      if (!view.canWait) return false
      engine.waitlist = [...(engine.waitlist ?? []), actor]
      break
    case 'leaveWaitlist':
    case 'declineReplacement':
      if (input.action === 'leaveWaitlist' ? !view.canWithdraw : !view.canDecline) return false
      engine.waitlist = engine.waitlist?.filter(id => id !== actor)
      if (engine.replacement?.offer?.candidate === actor) delete engine.replacement.offer
      break
    case 'acceptReplacement':
      if (!view.canAccept || view.price !== input.limit) return false
      admit(engine, actor)
      break
    default:
      return false
  }
  expireReplacements(engine, now, kickoff)
  return true
}

export function completeReplacement(engine: Engine, entering: Player[], share: bigint) {
  const request = engine.replacement
  const offer = request?.offer
  const owner = seats(engine).find(p => p.id === request?.owner)
  const substitute = entering[0]
  if (!request || !offer?.accepted || !owner || owner.basis !== share || request.basis !== share ||
    entering.length !== 1 || substitute.id !== offer.candidate || substitute.holds.length !== 1 ||
    substitute.limit !== share || substitute.basis !== 0n || engine.state !== 'admission-funded') {
    throw new Error('Check the original seat and replacement terms.')
  }
  const rank = seats(engine).indexOf(owner)
  const payout = add(engine, owner.id, 'refund', share)
  const credit = engine.legs.find(leg => leg.id === payout)
  if (!credit) throw new Error('Missing seat reimbursement.')
  credit.replacement = true
  const transfer = { from: owner.id, to: substitute.id, rank, basis: share, payment: substitute.holds[0], payout }
  engine.transfers = [...(engine.transfers ?? []), transfer]
  substitute.seatVersion = (owner.seatVersion ?? 1) + 1
  owner.basis = 0n
  const slot = engine.players.indexOf(owner)
  engine.players[engine.players.indexOf(substitute)] = owner
  engine.players[slot] = substitute
  engine.waitlist = engine.waitlist?.filter(id => id !== substitute.id)
  delete engine.replacement
}

export function restoreReplacement(engine: Engine, now: number) {
  const request = engine.replacement
  if (!request?.offer?.accepted) return
  const id = request.offer.candidate
  engine.waitlist = engine.waitlist?.filter(player => player !== id)
  delete request.offer
  expireReplacements(engine, now, request.deadline)
}
