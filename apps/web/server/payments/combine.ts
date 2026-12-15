import { randomBytes } from 'node:crypto'
import { display, football, pitch } from '@quorate/domain'
import type { CombineCommand, CombineOperation, CombineRecord, CombineView, GroupSize } from '../../lib/combine.ts'
import type { LiveGame } from '../../lib/testnet.ts'
import { Problem } from './booking.ts'
import { digest, players } from './config.ts'
import { apply } from './engine.ts'
import { eligible } from './engine-model.ts'
import { encode, type RecordGame } from './journal.ts'

const price = display(football[0].share)
const group = (captain: string) => ({ id: randomBytes(24).toString('hex'), captain, members: [captain], approved: false })
const signature = (g: RecordGame) => digest(encode(['mixed-5v5-v1', g.pool, g.id, g.slot, g.owner, price]))
const full = (r: CombineRecord) => r.six.members.length === 6 && r.four?.members.length === 4 &&
  new Set([...r.six.members, ...r.four.members]).size === 10
const active = (g: RecordGame, now: number) => g.engine.state === 'open' && g.slot.total === display(pitch) &&
  g.inventory?.mode === 'operator' && (g.inventory.status === 'pending' || g.inventory.status === 'leased') &&
  Date.parse(g.slot.deadline) > now && Date.parse(g.inventory.expiresAt) > now

function sideOf(record: CombineRecord, actor: string): GroupSize | undefined {
  if (record.six.members.includes(actor)) return 'six'
  if (record.four?.members.includes(actor)) return 'four'
}

function phaseOf(g: RecordGame, record: CombineRecord, now: number): CombineView['phase'] {
  if (record.declined) return 'declined'
  if (g.reference && g.engine.state === 'booked') return 'booked'
  if (!active(g, now) || record.fixture !== signature(g)) return 'closed'
  if (!full(record)) return 'forming'
  return record.six.approved && record.four?.approved ? 'approved' : 'voting'
}

function options(g: RecordGame, actor: string, now: number): CombineOperation[] {
  if (!active(g, now) || !players.includes(actor)) return []
  const r = g.engine.combine
  if (!r || r.declined) return actor === g.owner && !g.engine.players.length && !g.engine.legs.length ? ['start'] : []
  const side = sideOf(r, actor)
  const phase = phaseOf(g, r, now)
  if (phase === 'closed') return []
  const actions: CombineOperation[] = []
  if (!side && phase === 'forming') {
    if (r.six.members.length < 6) actions.push('six')
    if (!r.four && actor !== 'P10') actions.push('lead')
    if (r.four && r.four.members.length < 4) actions.push('four')
    return actions
  }
  if (!side) return []
  const chosen = r[side]
  if (chosen && chosen.captain === actor) {
    if (phase === 'voting' && !chosen.approved) actions.push('approve')
    actions.push('decline')
  } else if (!g.engine.legs.length) actions.push('withdraw')
  else actions.push('decline')
  return actions
}

export function changeCombine(g: RecordGame, actor: string, input: CombineCommand, online: boolean, now = Date.now()) {
  const { operation } = input
  if (input.action !== 'combine' || input.game !== g.id || input.version !== g.version ||
    Object.keys(input).length !== 4 || !options(g, actor, now).includes(operation))
    throw new Problem('Check the invitation and current group before continuing.')
  if (!online && operation !== 'withdraw' && operation !== 'decline')
    throw new Problem('Wait for the payment service before combining groups.')
  const e = g.engine
  if (operation === 'start') {
    e.combine = { six: group(actor), fixture: signature(g) }
    return
  }
  const r = e.combine
  if (!r) throw new Problem('Open a current proposal.')
  const side = sideOf(r, actor)
  if (operation === 'lead') {
    r.four = group(actor)
    return
  }
  if (operation === 'six' || operation === 'four') {
    const target = r[operation]
    if (!target || side) throw new Problem('Choose one available group.')
    target.members.push(actor)
    return
  }
  const chosen = side && r[side]
  if (!chosen) throw new Problem('Join one of these groups first.')
  if (operation === 'withdraw') {
    chosen.members = chosen.members.filter(member => member !== actor)
    r.six.approved = false
    if (r.four) r.four.approved = false
  } else if (operation === 'approve') chosen.approved = true
  else {
    r.declined = true
    if (e.legs.length) apply(e, { type: 'cancel' })
  }
}

export function guardCombine(g: RecordGame, actor: string, input: { action: string; limit?: string }, now = Date.now()) {
  const r = g.engine.combine
  if (!r || r.declined || g.engine.state !== 'open') return
  const phase = phaseOf(g, r, now)
  if (['grant', 'join', 'close'].includes(input.action) && phase !== 'approved')
    throw new Problem('Both captains must approve the two groups before funding.')
  if (input.action === 'join' && (!sideOf(r, actor) || input.limit !== price))
    throw new Problem(`Each member must approve exactly ${price} test CKB for this mixed game.`)
  if (input.action === 'close' && eligible(g.engine).length !== 10)
    throw new Problem('Wait for ten verified holds or cancel the mixed game.')
}

export function recordRecovery(g: RecordGame) {
  const r = g.engine.combine
  if (!r || r.declined || r.recoveredAt) return
  const booked = g.engine.players.filter(player => player.basis === football[0].share)
  if (!g.reference || g.inventory?.status !== 'booked' || !full(r) || !r.six.approved || !r.four?.approved ||
    r.fixture !== signature(g) || booked.length !== 10 || !booked.every(player => sideOf(r, player.id)))
    throw new Problem('Check the two groups before confirming the combined booking.')
  r.recoveredAt = new Date().toISOString()
}

export function decorateCombine(g: RecordGame, actor: string, view: LiveGame, now = Date.now()) {
  const r = g.engine.combine
  const operations = options(g, actor, now)
  if (!r && !operations.length) return view
  const side = r && sideOf(r, actor)
  const phase = r ? phaseOf(g, r, now) : 'available'
  view.combine = {
    phase, operations, side, price,
    six: r?.six.members.length ?? 0, four: r?.four?.members.length ?? 0,
    captain: side ? r?.[side]?.captain === actor : false,
    approvals: Number(!!r?.six.approved) + Number(!!r?.four?.approved),
    recovered: phase === 'booked' && !!r?.recoveredAt && g.inventory?.status === 'booked',
    funding: g.engine.legs.length > 0,
  }
  if (r && !r.declined && g.engine.state === 'open') {
    view.canJoin = view.canJoin && phase === 'approved' && !!side
    view.canClose = view.canClose && phase === 'approved' && eligible(g.engine).length === 10
    if (view.inventory) view.inventory.canGrant = view.inventory.canGrant && phase === 'approved'
  }
  return view
}
