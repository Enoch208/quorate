import type { Transfer } from '../payments/port.ts'
import { check, type Endpoint, hash, hex, quantity, record } from './rpc.ts'

export type Pair = { sender: Endpoint; receiver: Endpoint; venuePays: boolean }

function lock(input: unknown) {
  const tlc = record(input)
  const status = record(tlc.status)
  check(Object.keys(status).length === 1)
  const inbound = 'Inbound' in status
  const state = inbound ? status.Inbound : status.Outbound
  const known = inbound
    ? ['RemoteAnnounced', 'AnnounceWaitPrevAck', 'AnnounceWaitAck', 'Committed', 'LocalRemoved', 'RemoveAckConfirmed']
    : ['LocalAnnounced', 'Committed', 'RemoteRemoved', 'RemoveWaitPrevAck', 'RemoveWaitAck', 'RemoveAckConfirmed']
  check(typeof state === 'string' && known.includes(state), 'FIBER_TLC_STATE')
  check(tlc.forwarding_channel_id === null && tlc.forwarding_tlc_id === null, 'FIBER_ROUTED')
  const expiry = quantity(tlc.expiry)
  check(expiry <= BigInt(Number.MAX_SAFE_INTEGER))
  return {
    id: quantity(tlc.id), hash: hash(tlc.payment_hash), amount: quantity(tlc.amount),
    expiry: Number(expiry), inbound, committed: state === 'Committed', removed: state === 'RemoveAckConfirmed',
  }
}

async function channel(node: Endpoint, peer: Endpoint, player: boolean) {
  const result = record(await node.rpc('list_channels', { include_closed: false }))
  check(Array.isArray(result.channels))
  const channels = result.channels.map(record)
  const matching = channels.filter(row => row.pubkey === peer.key)
  check(matching.length === 1 && (!player || channels.length === 1), 'FIBER_DIRECT_CHANNEL')
  const data = matching[0]
  check(data.is_public === false && data.is_one_way === false && data.funding_udt_type_script === null, 'FIBER_CHANNEL_ASSET')
  check(record(data.state).state_name === 'ChannelReady' && data.enabled === true, 'FIBER_CHANNEL_DISABLED')
  const outpoint = data.channel_outpoint
  check(typeof outpoint === 'string' && /^0x[0-9a-f]{72}$/.test(outpoint), 'FIBER_OUTPOINT')
  check(Array.isArray(data.pending_tlcs))
  const locks = data.pending_tlcs.map(lock)
  const pending = locks.filter(item => !item.removed)
  const balance = {
    local: quantity(data.local_balance), remote: quantity(data.remote_balance),
    offered: quantity(data.offered_tlc_balance), received: quantity(data.received_tlc_balance),
  }
  const total = (inbound: boolean) => pending.reduce((sum, entry) => entry.inbound === inbound ? sum + entry.amount : sum, 0n)
  check(balance.offered === total(false) && balance.received === total(true), 'FIBER_LOCK_BALANCE')
  return { channelId: hash(data.channel_id), outpoint, balance, pending, locks }
}

export async function inspect({ sender, receiver, venuePays }: Pair) {
  const [from, to] = await Promise.all([channel(sender, receiver, !venuePays), channel(receiver, sender, venuePays)])
  check(from.channelId === to.channelId && from.outpoint === to.outpoint, 'FIBER_CHANNEL_MISMATCH')
  const snapshot = { channelId: from.channelId, outpoint: from.outpoint, sender: from.balance, receiver: to.balance }
  return { from, to, snapshot }
}

type Inspection = Awaited<ReturnType<typeof inspect>>

export function capacity({ from, to }: Inspection, amount: bigint, minimum: bigint[]) {
  hex(amount)
  check(minimum.every(value => value <= amount), 'FIBER_MINIMUM')
  const a = from.balance
  const b = to.balance
  check(a.local === b.remote && a.remote === b.local && a.offered === b.received && a.received === b.offered, 'FIBER_CHANNEL_SYNC')
  check(a.local >= a.offered + amount && b.remote >= b.received + amount, 'FIBER_LIQUIDITY')
  check(from.pending.filter(t => !t.inbound).length < 125 && to.pending.filter(t => t.inbound).length < 125, 'FIBER_TLC_LIMIT')
}

export function evidence({ from, to }: Inspection, t: Transfer) {
  const sent = from.locks.filter(item => item.hash === t.hash)
  const received = to.locks.filter(item => item.hash === t.hash)
  check(sent.length <= 1 && received.length <= 1, 'FIBER_DUPLICATE_LOCK')
  const a = sent[0]
  const b = received[0]
  check(!a || (!a.inbound && a.amount === t.amount), 'FIBER_OUTBOUND_LOCK')
  check(!b || (b.inbound && b.amount === t.amount), 'FIBER_INBOUND_LOCK')
  if (a && b) check(a.id === b.id && a.expiry === b.expiry, 'FIBER_TLC_MISMATCH')
  if (!a || !b || a.removed || b.removed) {
    return { cleared: !a && !b, removed: (!a || a.removed) && (!b || b.removed) }
  }
  if (!a.committed || !b.committed) return { cleared: false }
  check(from.balance.offered >= t.amount && to.balance.received >= t.amount, 'FIBER_LOCK_BALANCE')
  return { cleared: false, marginMs: a.expiry - Date.now() }
}
