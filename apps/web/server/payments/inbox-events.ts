import { bookingReference } from './calendar.ts'
import type { NoticeKind } from '../../lib/inbox.ts'
import { bundle, eligible, rates, seats } from './engine-model.ts'
import { canCollectInventory } from './inventory.ts'
import { latest, type RecordGame } from './journal.ts'
import { fresh } from './work.ts'

export type Event = {
  actor: string
  kind: NoticeKind
  key: string
  amount?: bigint
  expires?: number
  leg?: string
}

export function threshold(g: RecordGame, now: number) {
  const e = g.engine
  if (e.state !== 'open' || e.expired || now >= Date.parse(g.slot.deadline) || !canCollectInventory(g, now)) return
  const ready = eligible(e).filter(p => bundle(e, p).every(l => fresh(g, l, now)))
  const next = rates(e).find(r => r.size === ready.length + 1)
  if (e.combine && !e.combine.declined && next?.size !== 10) return
  if (!next || ready.some(p => p.limit < next.share)) return
  return next
}

export function activeEvents(g: RecordGame, now: number) {
  const e = g.engine
  const result: Event[] = []
  const deadline = Date.parse(g.slot.deadline)
  const start = Date.parse(g.slot.startsAt)
  if (e.state === 'open') {
    const r = e.combine
    if (g.inventory?.status === 'pending' && (!r || r.declined || (r.six.approved && r.four?.approved)))
      result.push({ kind: 'calendar', actor: 'V', key: 'calendar', expires: deadline })
    if (g.inventory?.status === 'leased')
      result.push({ kind: 'granted', actor: g.owner, key: 'granted', expires: deadline })
    if (r && !r.declined && r.six.members.length === 6 && r.four?.members.length === 4) {
      const key = [r.six.id, r.four.id, ...r.six.members, ...r.four.members].join('/')
      if (!r.six.approved || !r.four.approved) {
        for (const side of [r.six, r.four]) if (!side.approved)
          result.push({ actor: side.captain, kind: 'merge', key: `merge/${key}`, expires: deadline })
      } else {
        for (const actor of [...r.six.members, ...r.four.members]) if (!e.players.some(p => p.id === actor && p.active))
          result.push({ actor, kind: 'mixed', key: `mixed/${key}`, expires: deadline })
      }
    }
  }
  if (g.inventory?.review?.status === 'checking') {
    result.push({ actor: 'V', kind: 'decision', key: `calendar-review/${g.inventory.review.request}` })
  } else if (e.state === 'funded' || e.state === 'admission-funded') {
    const expires = g.inventory?.status === 'leased' ? Date.parse(g.inventory.expiresAt) : start
    const key = e.players.filter(p => p.active).flatMap(p => p.holds).join('/')
    result.push({ actor: 'V', kind: 'decision', key: `decision/${key}`, expires })
  }
  const offer = e.replacement?.offer
  if (e.state === 'booked' && offer && !offer.accepted)
    result.push({ kind: 'replacement', actor: offer.candidate, key: `seat/${offer.until}`, expires: offer.until })
  for (const l of e.legs) {
    const a = latest(g, l)
    if (!a || a.stage === 'done') continue
    if (l.decision !== 'cancel' && a.approval?.status === 'pending' && a.stage === 'prepared' && a.address &&
      (e.state === 'open' || e.state === 'admitting'))
      result.push({ actor: l.player, kind: 'wallet', key: `wallet/${a.hash}`, amount: l.amount, expires: a.approval.until })
    if (a.issue && (a.approval || l.kind !== 'hold'))
      result.push({ actor: l.player, kind: 'reconnect', key: `check/${a.hash}`, expires: l.kind === 'hold'
        ? Math.min(a.approval?.until ?? start, start) : (a.checked ?? now) + 600_000 })
  }
  return result.filter(item => item.expires === undefined ? item.key.startsWith('calendar-review/') : item.expires > now)
}

export function durableEvents(before: RecordGame, g: RecordGame) {
  const e = g.engine
  const old = before.engine
  const result: Event[] = []
  const notify = (recipients: string[], kind: NoticeKind, key: string) => {
    for (const actor of new Set(recipients)) result.push({ actor, kind, key })
  }
  if (e.state !== old.state) {
    const affected = [g.owner, 'V', ...old.players.filter(p => p.active || p.basis > 0n).map(p => p.id)]
    if (e.state === 'booked' && g.reference && (!g.inventory || (g.inventory.status === 'booked' &&
      bookingReference(g.inventory) === g.reference && g.inventory.fence))) {
      if (!before.reference) notify([g.owner, 'V', ...seats(e).map(p => p.id)], 'booked', 'confirmed')
      else for (const holder of seats(e)) {
        if (!seats(old).some(p => p.id === holder.id))
          notify([holder.id], 'booked', `confirmed/${holder.holds[0]}`)
      }
      for (const transfer of e.transfers?.slice(old.transfers?.length ?? 0) ?? [])
        notify([transfer.from], 'replaced', `replaced/${transfer.payment}`)
    }
    if (e.state === 'unfilled' || e.state === 'cancelled' || e.state === 'rejected') {
      const members = old.combine && !old.combine.declined ? [...old.combine.six.members, ...old.combine.four?.members ?? []] : []
      notify([...affected, ...members, ...old.waitlist ?? []], e.state === 'rejected' ? 'declined' : e.state, e.state)
    }
    if (e.state === 'recovering') notify(affected, 'recovering', `recovery/${e.legs.length}`)
  }
  for (const leg of e.legs) {
    if (leg.kind === 'hold') continue
    const previous = old.legs.find(l => l.id === leg.id)
    const base = { actor: leg.player, amount: leg.amount, leg: leg.id }
    if (!previous) result.push({ ...base, kind: 'owed', key: `owed/${leg.id}` })
    if (leg.status === 'paid' && previous?.status !== 'paid') {
      const attempt = latest(g, leg)
      if (attempt?.verified && attempt.evidence?.status === 'paid')
        result.push({ ...base, kind: 'received', key: `received/${leg.id}` })
    }
  }
  return result
}
