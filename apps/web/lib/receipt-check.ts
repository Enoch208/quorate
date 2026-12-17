import { display, football, paidGame, quoted, waiting } from '@quorate/domain'
import { signedReview } from './receipt-signature.ts'
import { amount } from './games.ts'

const digests = {
  A0: '3c994b4c8535545724e135db71ebbbeabdb4a26471d87b8164c6a7ebf82e30a3',
  A: '0017ab230c3c612c6754d88676e0dc776183a5100dc5c4ad1385742808542e0f',
  B: '83c27d85a6908dc02a4d1067289f6f175aca508a33ee02c522412aaaaa516c04',
}

export type RecordedGame = keyof typeof digests
type Row = Record<string, string>
const states = {
  held: ['Inflight', 'Received'],
  released: ['Failed', 'Cancelled'],
  paid: ['Success', 'Paid'],
} as const

function check(value: unknown): asserts value {
  if (!value) throw new Error('The recording could not be reconciled.')
}

function read(value: unknown, keys: string): Row {
  const fields = keys.split(' ')
  check(value && typeof value === 'object' && Object.keys(value).length === fields.length)
  const row = value as Row
  check(fields.every(key => Object.hasOwn(row, key) && typeof row[key] === 'string'))
  return row
}

function parseLegs(rows: unknown[]) {
  const held = new Map<string, Row>()
  const complete = new Set<string>()
  const legs: Row[] = []
  for (const value of rows) {
    const r = read(value, 'ref from to kind amount fee status sender receiver verified')
    const state = states[r.status as keyof typeof states]
    check(state && r.sender === state[0] && r.receiver === state[1])
    check(r.fee === '0.00' && /^T\d{3}$/.test(r.ref) && !complete.has(r.ref))
    check(new Date(r.verified).toISOString() === r.verified && r.verified.startsWith('2026-12-15T'))
    const start = held.get(r.ref)
    if (r.status === 'held') {
      check(!start)
      held.set(r.ref, r)
      continue
    }
    check(start && start.verified <= r.verified)
    check(['from', 'to', 'kind', 'amount'].every(key => r[key] === start[key]))
    check(r.kind === 'hold' ? r.to === 'V' : r.kind === 'refund' && r.from === 'V' && r.status === 'paid')
    held.delete(r.ref)
    complete.add(r.ref)
    legs.push(r)
  }
  check(!held.size)
  return legs.sort((a, b) => a.verified.localeCompare(b.verified))
}

export function reconcileReceipt(game: RecordedGame, record: unknown) {
  check(record && typeof record === 'object')
  const r = record as Record<string, unknown>
  check(r.schema === 'quorate-recording-v1' && r.game === game && r.recorded === '2026-12-15')
  check(r.network === 'CKB testnet' && r.fnn === '0.11.0-rc2' && r.wallets === 'prepared' && r.calendar === 'practice')
  check(Array.isArray(r.observations) && Array.isArray(r.balances))
  const legs = parseLegs(r.observations)
  const snapshots = new Map<string, Row>()
  for (const value of r.balances) {
    const b = read(value, 'phase player player_test_ckb venue_test_ckb in_flight_test_ckb')
    const key = b.player + '/' + b.phase
    check(!snapshots.has(key) && b.in_flight_test_ckb === '0.00')
    snapshots.set(key, b)
  }
  const take = (id: string, phase: string) => {
    const key = id + '/' + phase
    const row = snapshots.get(key)
    check(row)
    snapshots.delete(key)
    return { player: amount(row.player_test_ckb), venue: amount(row.venue_test_ckb) }
  }
  const [full, nine, eight] = football
  const tiers = [full.share, nine.share - full.share, eight.share - nine.share]
  const refunds = legs.filter(l => l.kind === 'refund')
  const planned = game === 'A0' ? waiting : quoted
  check(!refunds.length || legs.slice(-refunds.length).every(l => l.kind === 'refund'))
  const players = []
  let collected = 0n
  let released = 0n
  let repaid = 0n
  let matched = 0
  for (let i = 1; i <= full.size; i++) {
    const id = 'P' + String(i).padStart(2, '0')
    const holds = legs.filter(l => l.from === id)
    const credits = refunds.filter(l => l.to === id)
    const original = game === 'B' && i <= eight.size
    const present = game !== 'A0' || i < full.size
    const expected = !present ? [] : (game === 'B' ? original : i <= 7) ? tiers : [full.share]
    check(holds.length === expected.length && credits.length === Number(original))
    let paid = 0n
    let unused = 0n
    for (const step of expected) {
      const debit = game === 'B' || (game === 'A' && step === full.share)
      check(holds.some(l => l.amount === display(step) && l.status === (debit ? 'paid' : 'released')))
      if (debit) paid += step
      else unused += step
    }
    const returned = original ? amount(credits[0].amount) : 0n
    if (original) check(returned === paidGame.credit)
    const net = paid - returned
    const before = take(id, 'start')
    const after = take(id, 'end')
    check(before.player - after.player === net && after.venue - before.venue === net)
    if (game === 'B') {
      const during = take(id, 'after-three-returns')
      const cost = paid - (refunds.slice(0, 3).includes(credits[0]) ? returned : 0n)
      check(before.player - during.player === cost && during.venue - before.venue === cost)
    }
    if (present) players.push({
      id, paid: display(paid), released: display(unused), repaid: display(returned),
      net: display(net), before: display(before.player), after: display(after.player),
    })
    collected += paid
    released += unused
    repaid += returned
    matched += holds.length + credits.length
  }
  check(!snapshots.size && matched === legs.length)
  check(collected === (game === 'B' ? paidGame.gross : planned.collected))
  check(released === (game === 'B' ? 0n : planned.released) && repaid === (game === 'B' ? paidGame.returned : 0n))
  return {
    players, transfers: matched, observations: r.observations.length, collected: display(collected),
    released: display(released), repaid: display(repaid), retained: display(collected - repaid),
  }
}

export async function verifyRecording(game: RecordedGame, bytes: ArrayBuffer, audit: unknown) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const digest = Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2, '0')).join('')
  check(digests[game] === digest)
  const result = reconcileReceipt(game, JSON.parse(new TextDecoder().decode(bytes)))
  const review = await signedReview(audit, game, digest, result.transfers)
  return { ...result, ...review, digest }
}

export async function checkReceipt(game: RecordedGame) {
  check(Object.hasOwn(digests, game))
  const options: RequestInit = { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) }
  const root = '/evidence-data/' + game
  const [record, audit] = await Promise.all([fetch(root + '.json', options), fetch(root + '.audit.json', options)])
  check(record.ok && audit.ok)
  return verifyRecording(game, await record.arrayBuffer(), await audit.json())
}
