import { display } from '@quorate/domain'
import type { LiveGame } from '../../lib/testnet.ts'
import { check, hash, record } from '../fiber/rpc.ts'
import { walletLink } from '../signer/request.ts'
import { type Profile, requiresSignature } from './config.ts'
import { apply, type Leg } from './engine.ts'
import { type Attempt, check as verifyAttempt, decrypt, latest, type RecordGame } from './journal.ts'

type Decision = NonNullable<Attempt['approval']>['status']

export async function decision(p: Profile, a: Attempt, actor: string): Promise<Decision> {
  const node = p.nodes[actor]
  check(requiresSignature(p, actor) && p.walletOrigin && a.approval && node?.token, 'SIGNER_BINDING')
  const res = await fetch(new URL(`/decision/${hash(a.hash)}`, node.url), {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { Authorization: `Bearer ${node.token}` },
  })
  check(res.ok, 'SIGNER_UNREACHABLE')
  const { status } = record(await res.json())
  check(status === 'approved' || status === 'refused' || status === 'pending', 'SIGNER_DECISION')
  return status === 'pending' && Date.now() >= a.approval.until ? 'expired' : status
}

export function approve(
  g: RecordGame, leg: Leg, a: Attempt, status: Decision, now: number,
) {
  if (!a.approval) throw new Error('Missing wallet request.')
  a.approval.status = status
  delete a.issue
  if (status === 'approved') {
    a.stage = 'sent'
    a.sent = true
    a.unobserved = true
    return
  }
  if (status === 'expired' || status === 'refused') {
    leg.decision = 'cancel'
    a.next = 0
    apply(g.engine, { type: 'sync' })
    return
  }
  a.next = now + 1000
}

export function review(p: Profile, g: RecordGame, view: LiveGame, online: boolean, actor = 'P10') {
  if (!requiresSignature(p, actor)) return view
  const player = g.engine.players.find(r => r.id === actor)
  const token = p.nodes[actor]?.token
  if (!player || !p.walletOrigin || !token) return view
  for (const [i, id] of player.holds.entries()) {
    const leg = g.engine.legs.find(l => l.id === id)
    const a = leg && latest(g, leg)
    if (!leg || !a?.approval || !a.address) continue
    check(leg.player === actor && leg.kind === 'hold', 'SIGNER_BINDING')
    verifyAttempt(p, g, leg, a)
    const { status, until } = a.approval
    if (status === 'refused' || status === 'expired') {
      view.warning = status === 'refused' ? 'You declined this payment in your wallet.' : 'The wallet request expired.'
      return view
    }
    if (status !== 'pending' || a.stage !== 'prepared' || leg.decision === 'cancel' ||
      until <= Date.now() || !online || !['open', 'admitting'].includes(g.engine.state)) continue
    const amount = display(leg.amount)
    const url = walletLink(p.walletOrigin, token, {
      actor, game: g.id, slot: g.slot, amount, limit: display(player.limit),
      payee: p.nodes.V.key, hash: a.hash, invoice: decrypt(p.key, `invoice/${a.hash}`, a.address),
      late: Boolean(g.engine.batch?.late), until,
    })
    view.walletRequest = { url, amount, index: i + 1, count: player.holds.length, expiresAt: new Date(until).toISOString() }
    return view
  }
  return view
}
