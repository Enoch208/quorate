import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { display, football, pitch } from '@quorate/domain'
import { Problem, render, validId } from '../payments/booking.ts'
import { verifiedCollection, verifyHold } from '../payments/calendar-store.ts'
import { players, type Profile } from '../payments/config.ts'
import { canCollectInventory } from '../payments/inventory.ts'
import { check, decode, latest, type RecordGame } from '../payments/journal.ts'
import { validApprovalKey } from '../payments/mandate-signature.ts'
import { service } from '../payments/service.ts'
import { currentApproval, online } from '../payments/standing.ts'
import type { Tx } from '../payments/standing-log.ts'
import { verifyRecordedTrigger } from '../payments/standing-send.ts'
import { type DB, slotKey } from '../payments/store.ts'
import { fresh } from '../payments/work.ts'

const owner = 'P02'
const team = players.filter(id => id !== owner)
const { share, size } = football[0]
const limit = display(share)
const reference = (id: string) => `Practice-${id}`

function requirePractice(value: unknown): asserts value {
  if (!value) throw new Problem('Refresh the weekly practice game and check the worker and payment receipts.')
}

function dedicated(p: Profile) {
  requirePractice(p.standing?.actor === owner && p.standing.approvalKey && validApprovalKey(p.standing.approvalKey) &&
    p.nodes[owner]?.url === 'standing://private' && !p.nodes[owner].token && !p.nodes.P11 &&
    !p.operatorDesk && !p.practiceDigest && !p.device && !p.phoneOrigin && !p.walletOrigin &&
    p.inventory?.practice === true && p.inventory.mode === 'operator' && p.slot?.venue === 'Weekly practice' &&
    !p.slot.exactEight && !p.slot.reduction && p.slot.total === display(pitch) &&
    isDeepStrictEqual(p.slot.inventory, p.inventory))
}

// All service commands in a team action share a row lock. A failure rolls
// back the entire roster or cancellation before the worker sees any invoice.
async function transaction<T>(db: DB, p: Profile, action: (tx: Tx) => Promise<T>) {
  dedicated(p)
  return db.begin(async tx => {
    tx.begin = tx.savepoint
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`weekly-practice/${p.pool}`},0))`
    return action(tx)
  })
}

async function fixture(tx: Tx, p: Profile, id: string) {
  const rows = await tx`SELECT id,slot,data FROM q_games WHERE pool=${p.pool} FOR UPDATE`
  requirePractice(validId(id) && rows.length === 1 && rows[0].id === id && rows[0].slot === slotKey(p))
  const g = decode(rows[0].data)
  const i = g.inventory
  const e = g.engine
  requirePractice(g.pool === p.pool && g.id === id && g.owner === 'P01' && isDeepStrictEqual(p.slot, g.slot) &&
    i?.practice === true && i.mode === 'operator' && i.resource === p.inventory?.resource &&
    i.timeZone === p.inventory.timeZone && i.endsAt === p.inventory.endsAt && !i.review && !i.amendments &&
    !e.exactEight && !e.reduced && !e.combine && !e.replacement && !e.transfers?.length && !e.waitlist?.length)
  if (i.status !== 'pending') {
    requirePractice(i.calendarReference === reference(id))
    await verifyHold(tx, g)
  }
  return g
}

export async function weeklyPractice(db: DB, p: Profile): Promise<string> {
  return transaction(db, p, async tx => {
    requirePractice(await online(tx, p.pool))
    const [row] = await tx`SELECT id FROM q_games WHERE pool=${p.pool} LIMIT 1`
    const id = row?.id ?? (await service(tx, p, 'P01', null, { action: 'create' })).game?.id
    requirePractice(validId(id))
    const g = await fixture(tx, p, id)
    if (g.inventory?.status === 'pending') {
      const { game } = await service(tx, p, 'V', id, {
        action: 'grant', id, version: g.version, attested: true, calendarReference: reference(id),
      })
      requirePractice(game?.inventory?.status === 'leased' && game.inventory.practice)
    }
    return id
  })
}

function held(p: Profile, g: RecordGame, actor: string) {
  const player = g.engine.players.find(item => item.id === actor)
  const leg = g.engine.legs.find(l => l.player === actor)
  if (!leg || !player?.active || player.limit !== share || player.holds.length !== 1 || player.holds[0] !== leg.id ||
    leg.kind !== 'hold' || leg.amount !== share || leg.status !== 'held' || leg.decision !== 'hold' || !leg.verified) return
  const a = latest(g, leg)
  if (!a?.sent || !a.verified || a.verified > Date.now() || a.stage !== 'sent' || !fresh(g, leg, Date.now()) ||
    a.evidence?.status !== 'held' || a.evidence.fee !== 0n || a.evidence.sender !== 'Inflight' ||
    a.evidence.receiver !== 'Received') return
  check(p, g, leg, a)
  return a
}

async function authorised(tx: Tx, p: Profile, g: RecordGame) {
  const leg = g.engine.legs.find(l => l.player === owner)
  const a = g.engine.state === 'open' ? held(p, g, owner) : leg && latest(g, leg)
  const entry = g.standing
  if (!a?.sent || !leg?.verified || entry?.actor !== owner || entry.limit !== limit) return false
  const rule = await currentApproval(tx, p, g)
  if (!rule || rule.id !== g.id || rule.limit !== limit) return false
  const [proof] = await tx`SELECT d.payload,d.signature FROM q_standing_dispatches d
    JOIN q_standing_occurrences o ON d.game=o.game WHERE d.game=${g.id} AND d.hash=${a.hash}
    AND d.leg=${a.leg} AND d.dispatched_at IS NOT NULL AND o.actor=${owner} AND o.pool=${p.pool}
    AND o.day=${entry.date} AND o.revision=${entry.revision} AND o.digest=${entry.digest} AND o.amount=${String(share)}`
  return Boolean(proof && verifyRecordedTrigger(p, proof.payload, proof.signature))
}

// The original BOOK saved all nine joins in one transaction. Match that
// journal batch and every original hash before continuing without a new join.
async function originalTeam(tx: Tx, p: Profile, g: RecordGame) {
  const e = g.engine
  const open = e.state === 'open'
  if (e.players.length !== size || e.legs.length !== size || g.attempts.length !== size || e.expired ||
    new Set(g.attempts.map(a => a.hash)).size !== size || g.inventory?.status !== 'leased' || g.reference ||
    (open ? e.batch : !['settling', 'funded'].includes(e.state) || e.batch?.share !== share || e.batch.late)) return false
  const joins = await tx`SELECT actor, revision::int, recorded::text AS stamp, changes::jsonb->'attempts' AS attempts
    FROM q_journal WHERE game=${g.id} AND command='join' ORDER BY revision`
  if (joins.length !== team.length) return false
  return [owner, ...team].every((actor, index) => {
    const player = e.players[index]
    const leg = e.legs[index]
    const a = g.attempts[index]
    if (player.id !== actor || !player.active || player.basis !== 0n || player.limit !== share ||
      player.holds.length !== 1 || player.holds[0] !== leg.id || leg.player !== actor || leg.kind !== 'hold' ||
      leg.amount !== share || leg.allocated || leg.replacement || leg.status === 'released' || a.leg !== leg.id ||
      (open ? leg.decision !== 'hold' || leg.status === 'paid' : leg.decision !== 'settle' || !leg.verified || !a.sent))
      return false
    check(p, g, leg, a)
    if (actor === owner) return true
    const row = joins[index - 1]
    const first = row.attempts?.[0]
    return row.actor === actor && row.stamp === joins[0].stamp && row.revision === joins[0].revision + index - 1 &&
      row.attempts?.length === 1 && first?.stage === 'planned' && first.leg === leg.id &&
      first.hash === a.hash && first.signed === a.signed
  })
}

async function collected(tx: Tx, p: Profile, g: RecordGame) {
  const paid = await verifiedCollection(tx, g)
  requirePractice(g.standing?.actor === owner && g.standing.limit === limit &&
    g.engine.players.length === size && paid.length === size && g.engine.legs.length === size)
  for (const actor of players) {
    const leg = paid.find(l => l.player === actor)
    const player = g.engine.players.find(person => person.id === actor)
    requirePractice(leg?.amount === share && leg.decision === 'settle' && player?.limit === share &&
      player.holds.length === 1 && player.holds[0] === leg.id)
    const a = latest(g, leg)
    requirePractice(a)
    check(p, g, leg, a)
  }
}

async function summary(tx: Tx, p: Profile, g: RecordGame) {
  const ready = await online(tx, p.pool)
  const e = g.engine
  const me = render(g, owner, Date.now(), ready)
  const resume = ready && await originalTeam(tx, p, g)
  const canBook = ready && (resume || (e.state === 'open' && e.players.length === 1 && e.legs.length === 1)) &&
    (e.state === 'open' ? render(g, 'P01', Date.now(), ready).canClose :
      e.state === 'settling' ? canCollectInventory(g, Date.now()) : render(g, 'V', Date.now(), ready).canConfirm) &&
    await authorised(tx, p, g)
  const canCancel = ready && e.state === 'booked' && g.inventory?.status === 'booked' &&
    g.reference === reference(g.id) && render(g, 'V', Date.now(), ready).canCancel
  if (canCancel || (canBook && e.state === 'funded')) await collected(tx, p, g)
  const game = `Weekly practice · ${new Date(g.slot.startsAt).toUTCString()} · ${g.id.slice(0, 8)}`
  const gameStatus = ready ? `P02 · ${me.status} · ${me.held} held · ${me.paid} paid · ${me.owed} due · ${me.received} received back (test CKB)`
    : 'Payment worker offline. Check your receipt before continuing.'
  const progress = resume && canBook ? `Resume booking · ${e.state} · ${gameStatus}` : gameStatus
  return { game, gameStatus: progress, canBook, canCancel }
}

export async function weeklySummary(db: DB, p: Profile, id: string) {
  return transaction(db, p, async tx => summary(tx, p, await fixture(tx, p, id)))
}

export async function runTeam(db: DB, p: Profile, id: string, mode: 'BOOK' | 'CANCEL'): Promise<void> {
  await transaction(db, p, async tx => {
    const g = await fixture(tx, p, id)
    const view = await summary(tx, p, g)
    requirePractice(mode === 'BOOK' ? view.canBook : mode === 'CANCEL' && view.canCancel)
    if (mode === 'BOOK' && g.engine.players.length === size) return
    let version = g.version
    if (mode === 'CANCEL') {
      const { game } = await service(tx, p, 'V', id, { action: 'cancel', id, version })
      requirePractice(game?.state === 'cancelled' && game.totals.owed === display(pitch))
      version = game.version
    }
    for (const actor of team) {
      const { game } = await service(tx, p, actor, id, mode === 'BOOK'
        ? { action: 'join', limit, id, version } : { action: 'claim', id, version })
      requirePractice(game && (mode === 'BOOK' ? game.state === 'open' && game.limit === limit
        : game.state === 'cancelled' && game.owed === limit && !game.canClaim))
      version = game.version
    }
  })
  if (mode === 'CANCEL') return
  const until = performance.now() + 120_000
  while (performance.now() < until) {
    const done = await transaction(db, p, async tx => {
      const g = await fixture(tx, p, id)
      const e = g.engine
      requirePractice(await online(tx, p.pool) && await originalTeam(tx, p, g))
      if (e.state === 'open') {
        requirePractice(await authorised(tx, p, g))
        if (!players.every(actor => held(p, g, actor))) return false
        const { game } = await service(tx, p, 'P01', id, { action: 'close', id, version: g.version })
        requirePractice(game?.state === 'settling')
        return false
      }
      if (e.state === 'settling') return false
      requirePractice(e.state === 'funded' && e.batch?.share === share && !e.batch.late &&
        render(g, 'V', Date.now(), true).canConfirm)
      await collected(tx, p, g)
      const { game } = await service(tx, p, 'V', id, { action: 'confirm', id, version: g.version })
      requirePractice(game?.state === 'booked' && game.reference === reference(id) && game.totals.paid === display(pitch))
      return true
    })
    if (done) return
    await wait(250)
  }
  throw new Problem('The practice payment is still being checked. Review the original receipts.')
}
