import type postgres from 'postgres'
import {
  type AdmissionCommand, type AdmissionResult, type AdmissionView, admissionReasons,
} from '../../lib/admission.ts'
import { closes, confirmedSeats, currentPass, type Seat, verifyPass } from './admission-pass.ts'
import { Problem, validId } from './booking.ts'
import type { Profile } from './config.ts'
import { decode, type RecordGame } from './journal.ts'
import type { DB } from './store.ts'

export async function migrateAdmissions(tx: postgres.TransactionSql) {
  await tx`CREATE TABLE IF NOT EXISTS q_admissions (
    game text NOT NULL REFERENCES q_games(id), seat text NOT NULL, player text NOT NULL,
    revision integer NOT NULL CHECK(revision>0), actor text NOT NULL CHECK(actor='V'),
    method text NOT NULL CHECK(method IN ('scan','manual','provisional')),
    reason text, checked_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((method='scan')=(reason IS NULL)), PRIMARY KEY(game,seat))`
}

const unavailable = () => new Problem('This pass is unavailable. Check the game and the player’s current pass.')
const invalid = () => new Problem('Check the player and choose a reason for manual entry.')

function identify(p: Profile, g: RecordGame, roster: Seat[], request: AdmissionCommand['request']) {
  const now = Date.now()
  const end = closes(g)
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw invalid()
  const fields = Object.keys(request).length
  if (request.method === 'scan') {
    if (fields !== 2 || !(now < end)) throw unavailable()
    const holder = verifyPass(p, roster, request.code, now)
    if (!holder) throw new Problem('This code is invalid or expired. Ask the player for a fresh pass.')
    return { holder, reason: null, checkedAt: new Date(now) }
  }
  if (request.method !== 'manual' && request.method !== 'provisional') throw invalid()
  if (!admissionReasons.includes(request.reason)) throw invalid()
  const holder = roster.find(row => row.seat === request.seat)
  if (!holder) throw unavailable()
  if (request.method === 'manual') {
    if (fields !== 3) throw invalid()
    if (!(now < end)) throw unavailable()
    return { holder, reason: request.reason, checkedAt: new Date(now) }
  }
  if (fields !== 4 || request.reason !== 'Network outage' || typeof request.at !== 'string') throw invalid()
  const checkedAt = new Date(request.at)
  const at = checkedAt.getTime()
  if (!(at >= holder.paidAt && at < end && at <= now && now - at <= 86_400_000) || checkedAt.toISOString() !== request.at)
    throw new Problem('Review this provisional entry. It falls outside the paid booking or the 24-hour review period.')
  return { holder, reason: request.reason, checkedAt }
}

export async function checkIn(db: DB, p: Profile, actor: string, input: AdmissionCommand): Promise<AdmissionResult> {
  if (actor !== 'V' || input?.action !== 'attendance' || !validId(input.game))
    throw new Problem('Only the venue can check in players.')
  return db.begin(async tx => {
    const [record] = await tx`SELECT data FROM q_games WHERE pool=${p.pool} AND id=${input.game} FOR UPDATE`
    if (!record) throw unavailable()
    const g = decode(record.data)
    if (g.id !== input.game) throw unavailable()
    const roster = await confirmedSeats(tx, p, g)
    const { holder, reason, checkedAt } = identify(p, g, roster, input.request)
    const { seat, revision, player } = holder
    const [added] = await tx`INSERT INTO q_admissions(game,seat,revision,player,actor,method,reason,checked_at)
      VALUES(${g.id},${seat},${revision},${player},${actor},${input.request.method},${reason},${checkedAt})
      ON CONFLICT(game,seat) DO NOTHING RETURNING checked_at`
    const [row] = added ? [added] : await tx`SELECT checked_at FROM q_admissions WHERE game=${g.id} AND seat=${seat}`
    return { player, checkedAt: row.checked_at.toISOString(), duplicate: !added }
  })
}

export async function admissionView(
  db: DB, p: Profile, g: RecordGame, actor: string, result?: AdmissionResult,
): Promise<AdmissionView | undefined> {
  const venue = actor === 'V'
  if (!venue && !g.engine.players.some(player => player.id === actor && player.basis > 0n)) return
  const roster = await confirmedSeats(db, p, g)
  if (!roster.length) return
  const entries = await db`SELECT seat,checked_at FROM q_admissions WHERE game=${g.id}`
  const seen = new Map<string, string>(entries.map(row => [row.seat, row.checked_at.toISOString()]))
  const now = Date.now()
  const open = now < closes(g)
  if (venue) return {
    role: 'venue', open, result,
    roster: roster.map(({ seat, player }) => ({ player, seat, checkedAt: seen.get(seat) ?? null })),
  }
  const holder = roster.find(row => row.player === actor)
  if (!holder) return
  const checkedAt = seen.get(holder.seat) ?? null
  return {
    role: 'player', player: actor, checkedAt,
    pass: !checkedAt && open ? currentPass(p, g, holder, now) : undefined,
  }
}
