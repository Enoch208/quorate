import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Transfer } from '../payments/port.ts'
import type { Pair } from './channel.ts'
import { check, type Endpoint, FiberError, hash, hex, quantity, record } from './rpc.ts'

const expiry = 600n
const finalDelta = 9_600_000n

export function verifySecret(secret: unknown, t: Transfer) {
  const bytes = Buffer.from(hash(secret).slice(2), 'hex')
  check(`0x${createHash('sha256').update(bytes).digest('hex')}` === t.hash, 'FIBER_PREIMAGE')
}

export function invoiceTerms(input: unknown, t: Transfer, receiver: Endpoint) {
  const invoice = record(input)
  check(invoice.currency === 'Fibt' && quantity(invoice.amount) === t.amount, 'FIBER_INVOICE_AMOUNT')
  check(typeof invoice.signature === 'string' && /^(?:[01][0-9a-f]){104}$/.test(invoice.signature), 'FIBER_SIGNATURE')
  const data = record(invoice.data)
  check(data.payment_hash === t.hash && Array.isArray(data.attrs), 'FIBER_INVOICE_HASH')
  const attrs = new Map<string, unknown>()
  for (const item of data.attrs) {
    const pairs = Object.entries(record(item))
    check(pairs.length === 1 && !attrs.has(pairs[0][0]), 'FIBER_INVOICE_ATTRIBUTES')
    attrs.set(...pairs[0])
  }
  check(attrs.get('payee_public_key') === receiver.key && attrs.get('hash_algorithm') === 'sha256', 'FIBER_PAYEE')
  check(quantity(attrs.get('expiry_time')) === expiry
    && quantity(attrs.get('final_htlc_minimum_expiry_delta')) === finalDelta, 'FIBER_EXPIRY')
  check(attrs.size === 5 && isDeepStrictEqual(attrs.get('feature'), []), 'FIBER_INVOICE_FEATURE')
  const time = quantity(data.timestamp)
  check(time > 0n && time <= BigInt(Date.now() + 30_000), 'FIBER_TIMESTAMP')
  return Number(time + expiry * 1000n)
}

export async function readInvoice({ receiver, sender }: Pair, t: Transfer) {
  const raw = await receiver.rpc('get_invoice', { payment_hash: t.hash })
  if (raw === null) return null
  const { invoice, invoice_address: address, status } = record(raw)
  check(typeof status === 'string' && ['Open', 'Received', 'Cancelled', 'Expired', 'Paid'].includes(status), 'FIBER_INVOICE_STATE')
  check(typeof address === 'string' && address.startsWith(`fibt${t.amount}1`) && address.length < 32_768, 'FIBER_ADDRESS')
  const expiresAt = invoiceTerms(invoice, t, receiver)
  const parsed = record(await sender.rpc('parse_invoice', { invoice: address }))
  check(isDeepStrictEqual(parsed.invoice, invoice), 'FIBER_INVOICE_MISMATCH')
  return { status, address, expiresAt }
}

export function payable(offer: Awaited<ReturnType<typeof readInvoice>>) {
  check(offer && offer.status === 'Open', 'FIBER_INVOICE_NOT_OPEN')
  check(offer.expiresAt > Date.now() + 5000, 'FIBER_INVOICE_EXPIRED')
  return offer.address
}

export async function issue(pair: Pair, t: Transfer, preimage?: string, independent = false) {
  if (preimage !== undefined) {
    check(pair.venuePays && t.from === 'V' && (independent ? /^P(0[1-9]|10)$/.test(t.to) : t.to === 'P10'), 'FIBER_DEVICE_REFUND')
    verifySecret(preimage, t)
  }
  const existing = await readInvoice(pair, t)
  if (existing) return payable(existing)
  let created: unknown
  try {
    created = await pair.receiver.rpc('new_invoice', {
      amount: hex(t.amount), currency: 'Fibt', payment_hash: t.hash, hash_algorithm: 'sha256',
      ...(preimage !== undefined && { payment_preimage: preimage }),
      expiry: hex(expiry), final_expiry_delta: hex(finalDelta), allow_mpp: false, allow_trampoline_routing: false,
    })
  } catch (error) {
    if (!(error instanceof FiberError)) throw error
    const restored = await readInvoice(pair, t)
    if (!restored) throw error
    return payable(restored)
  }
  const response = record(created)
  invoiceTerms(response.invoice, t, pair.receiver)
  const address = payable(await readInvoice(pair, t))
  check(response.invoice_address === address, 'FIBER_INVOICE_MISMATCH')
  return address
}

export function validatePayment(result: unknown, t: Transfer) {
  const data = record(result)
  check(data.payment_hash === t.hash, 'FIBER_PAYMENT_HASH')
  const status = data.status
  check(typeof status === 'string' && ['Created', 'Inflight', 'Success', 'Failed'].includes(status), 'FIBER_PAYMENT_STATE')
  check(quantity(data.fee) === 0n, 'FIBER_FEE')
  if (data.payment_preimage != null) {
    check(status === 'Success', 'FIBER_SECRET_EXPOSED')
    verifySecret(data.payment_preimage, t)
  }
  return status
}

export async function payment(sender: Endpoint, t: Transfer) {
  const result = await sender.rpc('get_payment', { payment_hash: t.hash })
  return result === null ? 'Missing' : validatePayment(result, t)
}
