import type { Fiber } from '@nervosnetwork/fiber-js'
import type { WalletRequest } from '../signer/request.ts'
import { ensure, post } from './node.js'

export function steps(request: WalletRequest, venue: string, history: string[], seat?: string) {
  const { payee, actor, late, amount, hash, limit, until, slot, invoice } = request
  const reduced = slot.total === '60.00'
  const rule = slot.reduction
  if (reduced) {
    ensure(rule && rule.prior === '72.00' && slot.inventory?.mode === 'operator' && slot.inventory.practice === false &&
      typeof rule.revision === 'string' && typeof rule.previous === 'string' && rule.revision !== rule.previous &&
      /^[a-f0-9]{48}$/.test(rule.previous) && /^[a-f0-9]{48}$/.test(rule.revision) && typeof rule.effectiveAt === 'string' &&
      Date.parse(rule.effectiveAt) <= Date.now() && Date.parse(rule.effectiveAt) < Date.parse(slot.deadline))
  } else ensure(slot.total === '72.00' && rule === undefined)
  const caps = reduced ? ['6.00'] : ['7.20', '8.00', '9.00']
  const holds = reduced ? ['6.00'] : ['7.20', '0.80', '1.00']
  if (seat) ensure(/^P(0[1-9]|10)$/.test(seat) && slot.inventory?.practice === false)
  ensure(payee === venue && actor === (seat ?? 'P10') && /^0x[0-9a-f]{64}$/.test(hash))
  ensure(typeof late === 'boolean' && Number.isSafeInteger(until) && caps.includes(limit) && Date.now() < Math.min(until, Date.parse(late ? slot.startsAt : slot.deadline)))
  ensure(late ? !history.length && caps.includes(amount) && amount <= limit :
    history.length <= caps.indexOf(limit) && amount === holds[history.length])
  const principal = BigInt(amount.replace('.', '')) * 1000000n
  ensure(invoice.startsWith(`fibt${principal}1`))
  return principal
}

export function verifyInvoice(request: WalletRequest, amount: bigint, raw: unknown) {
  const invoice = raw as { currency: string; amount: string; signature: string;
    data: { payment_hash: string; timestamp: string; attrs: Record<string, string>[] } }
  ensure(invoice.currency === 'Fibt' && BigInt(invoice.amount) === amount &&
    /^(?:[01][0-9a-f]){104}$/.test(invoice.signature) && invoice.data.payment_hash === request.hash)
  const { timestamp, attrs } = invoice.data
  ensure(BigInt(timestamp) <= BigInt(Date.now() + 30000) && BigInt(timestamp) > BigInt(Date.now() - 595000))
  const fields = new Map(attrs.flatMap(attr => Object.entries(attr)))
  ensure(attrs.length === 5 && fields.size === 5 && attrs.every(attr => Object.keys(attr).length === 1))
  ensure(fields.get('payee_public_key') === request.payee && fields.get('hash_algorithm') === 'sha256' &&
    BigInt(fields.get('expiry_time') ?? 0) === 600n && BigInt(fields.get('final_htlc_minimum_expiry_delta') ?? 0) === 9600000n &&
    JSON.stringify(fields.get('feature')) === '[]')
}

export async function channel(node: Fiber, venue: string) {
  const { channels } = await node.listChannels({ include_closed: false })
  if (!channels.length) return
  const c = channels[0]
  ensure(channels.length === 1 && c.pubkey === venue && c.is_public === false && !c.funding_udt_type_script &&
    'is_one_way' in c && c.is_one_way === false)
  return c
}

async function validate(node: Fiber, venue: string, request: WalletRequest, seat?: string) {
  const historyKey = `approved/${request.game}`
  const previous = localStorage.getItem(historyKey)
  const terms = JSON.stringify([request.limit, request.payee, request.late, request.slot])
  const saved = previous === null ? { terms, hashes: [] } : JSON.parse(previous)
  ensure(saved?.terms === terms && Array.isArray(saved.hashes))
  const history: string[] = saved.hashes
  ensure(history.length <= 2 && history.every(hash => typeof hash === 'string' && /^0x[a-f0-9]{64}$/.test(hash)) &&
    new Set(history).size === history.length && !history.includes(request.hash))
  const amount = steps(request, venue, history, seat)
  const result = await node.parseInvoice({ invoice: request.invoice })
  verifyInvoice(request, amount, result.invoice)
  const c = await channel(node, venue)
  ensure(c?.enabled && c.state.state_name === 'ChannelReady' && BigInt(c.local_balance) >= amount + BigInt(c.offered_tlc_balance))
  return { amount, history, historyKey, terms, previous }
}

export async function review(node: Fiber, venue: string, link: string, remember?: (game: string) => void, seat?: string) {
  const { request, decision, game } = await post<{request?: WalletRequest; decision?: string; game?: string}>('/review', { link })
  if (decision) {
    if (game) remember?.(game)
    return
  }
  ensure(request)
  remember?.(request.game)
  const initial = await validate(node, venue, request, seat)
  const reviewed = JSON.stringify(request)
  let decided = false
  async function act(approved: boolean, connected = () => true) {
    ensure(request && typeof approved === 'boolean' && !decided && JSON.stringify(request) === reviewed)
    decided = true
    const { amount, history, historyKey, terms, previous } = await validate(node, venue, request, seat)
    ensure(connected() && initial.previous === previous && JSON.stringify(request) === reviewed)
    const response = await post<{ recorded?: boolean }>('/decision', { link, decision: approved ? 'approved' : 'refused' })
    ensure(response.recorded === true)
    if (!approved) return
    // Persist consent before entering the SDK. An ambiguous result must never
    // cause an automatic resend, even if the tab is reloaded.
    ensure(connected() && JSON.stringify(request) === reviewed && localStorage.getItem(historyKey) === previous)
    localStorage.setItem(historyKey, JSON.stringify({ terms, hashes: [...history, request.hash] }))
    steps(request, venue, history, seat)
    const sent = await node.sendPayment({ invoice: request.invoice, amount: `0x${amount.toString(16)}`,
      payment_hash: request.hash as `0x${string}`, target_pubkey: venue, max_fee_amount: '0x0' })
    ensure(sent.payment_hash === request.hash && ['Created', 'Inflight', 'Success'].includes(sent.status) && BigInt(sent.fee) === 0n)
  }
  return { request, act }
}
