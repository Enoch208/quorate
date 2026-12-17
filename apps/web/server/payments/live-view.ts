import { display, football } from '@quorate/domain'
import type { LiveView, Progress, Receipt } from '../../lib/live.ts'
import { render } from './booking.ts'
import { eligible, terminal } from './engine-model.ts'
import { latest, type RecordGame } from './journal.ts'
import { judgeStatus, mayJoin, running } from './judge.ts'
import { finished } from './practice.ts'
import type { Profile } from './config.ts'
import { type DB, operating } from './store.ts'

export function progress(g: RecordGame, online: boolean, now: number): Progress {
  const { legs, state, players } = g.engine
  const holds = legs.filter(leg => leg.kind === 'hold')
  const paid = holds.filter(leg => leg.status === 'paid')
  const released = holds.filter(leg => leg.status === 'released' && leg.verified)
  const refunds = legs.filter(leg => leg.kind !== 'hold')
  const returned = refunds.filter(leg => leg.status === 'paid')
  const total = (items: typeof legs) => display(items.reduce((sum, leg) => sum + leg.amount, 0n))
  const checked = g.attempts.reduce((last, a) => Math.max(last, a.verified ?? 0), 0)
  const booked = g.inventory?.status === 'booked' || g.inventory?.status === 'cancelled'
  const verified = state === 'open' ? eligible(g.engine).length : players.filter(player =>
    player.holds.length && player.holds.every(id => holds.some(leg => leg.id === id && leg.verified))).length
  const teammates = players.filter(player => player.id !== 'P10')
  const complete = finished(g, now)
  const unresolved = legs.find(leg => !terminal(leg) && latest(g, leg)?.issue)
  const issue = unresolved && latest(g, unresolved)?.issue
  const failed = refunds.some(leg => leg.status === 'released')
  return {
    slot: g.slot, state, booked, complete, reserved: !!g.inventory?.grantedAt, players: verified,
    pending: holds.filter(leg => !terminal(leg) && leg.status !== 'held').length,
    high: teammates.filter(player => player.limit === football[2].share).length,
    low: teammates.filter(player => player.limit === football[0].share).length,
    held: total(holds.filter(leg => leg.status === 'held')),
    collected: total(paid), released: total(released), refunded: total(returned),
    owed: total(refunds.filter(leg => leg.status !== 'paid')),
    paidCount: paid.length, releaseCount: released.length, refundCount: returned.length,
    checked: checked ? new Date(checked).toISOString() : null,
    issue: complete ? g.guideFailure?.message ?? null : !online ? 'Wallet checks are unavailable. These are the last verified amounts.' :
      failed ? 'A refund still needs checking. New games are paused.' :
        issue ?? g.guideFailure?.message ?? null,
  }
}

export function receipt(g: RecordGame, online: boolean, now: number): Receipt {
  const { id, version, limit, held, paid, released, received, owed, canJoin } = render(g, 'P10', now, online)
  const proofs = render(g, 'V', now, online).proofs.map((proof, i) => ({
    ...proof, yours: g.engine.legs[i].player === 'P10',
  }))
  return { id, version, limit, held, paid, released, received, owed, canJoin: canJoin && mayJoin(g), proofs }
}

export async function liveView(db: DB, p: Profile, session: string): Promise<LiveView> {
  const now = Date.now()
  const [{ games, active, limit }, online] = await Promise.all([judgeStatus(db, p, now), operating(db, p.pool)])
  const own = session && games.find(g => g.judgeSession === session)
  const watching = active && active !== own
  const reason = watching ? limit ? `A game is running. ${limit}` : running(active, now) : active ? null :
    limit ?? (online ? null : 'The wallets are offline. We’ll check again shortly.')
  const view: LiveView = { available: !active && !reason, reason }
  if (own) {
    view.current = progress(own, online, now)
    view.receipt = receipt(own, online, now)
  }
  if (watching) view.watching = progress(active, online, now)
  if (!own && !active && games[0]) view.previous = progress(games[0], online, now)
  return view
}
