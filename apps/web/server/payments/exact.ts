import { createHmac } from 'node:crypto'
import { exactEightRates, regularTotal } from '../../lib/price.ts'
import type { Profile } from './config.ts'
import { check, latest, type RecordGame } from './journal.ts'

const { share, size } = exactEightRates[0]

export function sealExact(p: Profile, g: RecordGame) {
  const terms = ['quorate.exact-eight.v1', p.pool, g.id, g.owner, 'test CKB', p.nodes.V.key, g.slot, size, String(share)]
  return createHmac('sha256', p.key).update(JSON.stringify(terms)).digest('hex')
}

export function validExact(p: Profile, g: RecordGame) {
  const { engine: e, slot, inventory: i } = g
  const field = slot.inventory
  if (!p.slot?.exactEight || p.practiceDigest || p.walletOrigin || p.phoneOrigin || p.operatorDesk ||
    p.standing || p.device || p.nodes.P11 || g.standing || g.pool !== p.pool || g.owner !== 'P01' ||
    slot.exactEight !== true || slot.reduction || slot.total !== regularTotal || !field || !i || i.mode !== 'operator' ||
    i.practice !== field.practice || i.resource !== field.resource || i.timeZone !== field.timeZone ||
    i.endsAt !== field.endsAt || i.amendments !== 0 ||
    Date.parse(i.expiresAt) !== Math.min(Date.parse(slot.startsAt), Date.parse(slot.deadline) + 600_000) ||
    g.priceSeal !== sealExact(p, g) || e.exactEight !== true || e.reduced || e.combine || e.replacement ||
    e.waitlist || e.transfers || e.state === 'admitting' || e.state === 'admission-funded') return false
  const used = e.players.filter(player => player.active || player.basis > 0n)
  if (used.length > size || (e.batch && (e.batch.late || e.batch.share !== share || used.length !== size)) ||
    (e.state === 'booked' && e.players.filter(player => player.basis === share).length !== size) ||
    new Set(e.players.map(player => player.id)).size !== e.players.length ||
    new Set(e.legs.map(leg => leg.id)).size !== e.legs.length) return false
  return e.players.every(player => /^P(0[1-9]|10)$/.test(player.id) && Object.hasOwn(p.nodes, player.id) &&
    player.limit === share && (player.basis === 0n || player.basis === share) && player.holds.length === 1 &&
    e.legs.some(l => l.id === player.holds[0] && l.player === player.id && l.kind === 'hold')) &&
    e.legs.every(l => l.amount === share && !l.replacement && (l.kind === 'compensation' ||
      (l.kind === 'hold' && (l.decision === 'cancel' || e.players.some(a => a.holds[0] === l.id)))))
}

export function exactCollections(g: RecordGame, p?: Profile) {
  if (!g.engine.exactEight) return true
  const collected = g.engine.legs.filter(l => l.kind === 'hold' && l.status === 'paid')
  const hashes = new Set<string>()
  for (const leg of collected) {
    const a = latest(g, leg)
    if (!a?.verified || !a.sent || a.stage !== 'done' || leg.decision !== 'settle' ||
      a.evidence?.status !== 'paid' || a.evidence.sender !== 'Success' || a.evidence.receiver !== 'Paid' ||
      a.evidence.fee !== 0n || !g.engine.players.some(v => v.active && v.id === leg.player && v.holds[0] === leg.id)) return false
    if (p) check(p, g, leg, a)
    hashes.add(a.hash)
  }
  return collected.length === size && hashes.size === size
}
