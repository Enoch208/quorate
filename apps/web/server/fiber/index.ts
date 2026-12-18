import type { FiberPort, Observation, Transfer } from '../payments/port.ts'
import { capacity, evidence, inspect, type Pair } from './channel.ts'
import { invoiceTerms, issue, payable, payment, readInvoice, validatePayment, verifySecret } from './invoice.ts'
import { check, type Endpoint, endpoint, FiberError, hash, hex, type NodeConfig, record, testnetChain } from './rpc.ts'

export { testnetChain }
export { inspectNode } from './node.ts'
export type FiberSnapshot = Awaited<ReturnType<typeof inspect>>['snapshot']
export type Snapshot = FiberSnapshot

async function state(pair: Pair, t: Transfer) {
  const [payer, offer, channel] = await Promise.all([
    payment(pair.sender, t), readInvoice(pair, t), inspect(pair),
  ])
  const lock = evidence(channel, t)
  return { payer, offer, lock, channel }
}

async function observePair(pair: Pair, t: Transfer): Promise<Observation> {
  const { payer, offer, lock } = await state(pair, t)
  const receiver = offer?.status ?? 'Missing'
  const { cleared, marginMs } = lock
  const result = { sender: payer, receiver, fee: 0n }
  if (payer === 'Missing' && !cleared) return { ...result, sender: 'Unknown', status: 'unknown' }
  if (payer === 'Missing' && cleared && (receiver === 'Cancelled' || receiver === 'Expired'))
    return { ...result, status: 'unknown', inactive: true }
  if (payer === 'Missing' && receiver === 'Open' && cleared) return { ...result, status: 'open' }
  if (payer === 'Inflight' && receiver === 'Received' && marginMs !== undefined && marginMs > 0) {
    return { ...result, status: 'held', marginMs }
  }
  if (payer === 'Success' && receiver === 'Paid' && cleared) return { ...result, status: 'paid' }
  if (payer === 'Failed' && ['Cancelled', 'Expired'].includes(receiver) && (cleared || lock.removed)) {
    return { ...result, status: 'released' }
  }
  if ((receiver === 'Open' && ['Created', 'Inflight', 'Failed'].includes(payer))
    || (receiver === 'Received' && payer === 'Inflight' && marginMs === undefined && !cleared)
    || (receiver === 'Cancelled' && ['Created', 'Inflight'].includes(payer))) {
    return { ...result, status: 'pending' }
  }
  return { ...result, status: 'unknown' }
}

export function createFiber(nodes: Record<string, NodeConfig>, chain: string, independent = false) {
  check(chain === testnetChain, 'FIBER_NETWORK')
  const peers = new Map<string, Endpoint>()
  for (const [id, config] of Object.entries(nodes)) {
    const peer = endpoint(config)
    check(/^(V|P\d\d)$/.test(id) && ![...peers.values()].some(p => p.key === peer.key || p.address === peer.address),
      'FIBER_NODE_BINDING')
    peers.set(id, peer)
  }
  check(peers.has('V') && peers.size > 1, 'FIBER_NODE_BINDING')

  async function bind(from: string, to: string) {
    const sender = peers.get(from)
    const receiver = peers.get(to)
    check(sender && receiver && from !== to && (from === 'V' || to === 'V'), 'FIBER_PARTIES')
    const minimum = await Promise.all([sender.verify(), receiver.verify()])
    return { sender, receiver, venuePays: from === 'V', minimum }
  }

  function validate(t: Transfer) {
    hash(t.hash)
    hex(t.amount)
    return bind(t.from, t.to)
  }

  const port: FiberPort = {
    async ready(from, to, amount) {
      const pair = await bind(from, to)
      capacity(await inspect(pair), amount, pair.minimum)
    },
    async offer(t) {
      const venue = peers.get('V')
      check(venue && (independent ? /^P(0[1-9]|10)$/.test(t.from) : t.from === 'P10') &&
        t.to === 'V' && peers.has(t.from), 'FIBER_DEVICE_OFFER')
      hash(t.hash)
      hex(t.amount)
      check(await venue.verify() <= t.amount, 'FIBER_MINIMUM')
      return issue({ sender: venue, receiver: venue, venuePays: false }, t)
    },
    async invoice(t, preimage) {
      check(!independent || (t.from === 'V' && preimage !== undefined), 'FIBER_DEVICE_REFUND')
      const pair = await validate(t)
      return issue(pair, t, preimage, independent)
    },
    async send(t, address, authorise) {
      check(!independent || t.from === 'V', 'SIGNER_REQUIRED')
      const pair = await validate(t)
      const { payer, offer, lock, channel } = await state(pair, t)
      check(payer === 'Missing' && lock.cleared, 'FIBER_ALREADY_SENT')
      check(payable(offer) === address, 'FIBER_ADDRESS')
      capacity(channel, t.amount, pair.minimum)
      if (authorise) await authorise()
      const sent = await pair.sender.rpc('send_payment', {
        invoice: address, target_pubkey: pair.receiver.key, amount: hex(t.amount),
        payment_hash: t.hash, max_fee_amount: '0x0',
      })
      check(validatePayment(sent, t) !== 'Failed', 'FIBER_SEND_FAILED')
    },
    async observe(t) {
      try {
        return await observePair(await validate(t), t)
      } catch (error) {
        if (!(error instanceof FiberError)) throw error
        return { status: 'unknown', sender: 'Unknown', receiver: 'Unknown', fee: 0n }
      }
    },
    async settle(t, secret) {
      verifySecret(secret, t)
      const pair = await validate(t)
      const before = await observePair(pair, t)
      if (before.status === 'paid') return
      check(before.status === 'held' && (before.marginMs ?? 0) > 300_000, 'FIBER_NOT_SETTLEABLE')
      const result = await pair.receiver.rpc('settle_invoice', { payment_hash: t.hash, payment_preimage: secret })
      check(Object.keys(record(result)).length === 0, 'FIBER_SETTLE_RESPONSE')
      const after = await observePair(pair, t)
      check(after.receiver === 'Paid' || after.receiver === 'Received', 'FIBER_SETTLE_UNCERTAIN')
    },
    async cancel(t) {
      const pair = await validate(t)
      const before = await observePair(pair, t)
      if (['Cancelled', 'Expired'].includes(before.receiver)) return
      check((before.receiver === 'Open' && ['open', 'pending'].includes(before.status))
        || before.status === 'held', 'FIBER_NOT_CANCELLABLE')
      const result = record(await pair.receiver.rpc('cancel_invoice', { payment_hash: t.hash }))
      check(result.status === 'Cancelled', 'FIBER_CANCEL_RESPONSE')
      invoiceTerms(result.invoice, t, pair.receiver)
      const after = await observePair(pair, t)
      check(after.receiver === 'Cancelled', 'FIBER_CANCEL_UNCERTAIN')
    },
  }

  return {
    ...port,
    async snapshot(from: string, to: string) {
      return (await inspect(await bind(from, to))).snapshot
    },
  }
}
