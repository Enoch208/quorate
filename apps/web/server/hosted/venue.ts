import { verifySecret } from '../fiber/invoice.ts'
import { check, type Endpoint, hash, hex, quantity, record } from '../fiber/rpc.ts'
import { checkPins, digest, maxFee, parseInvoice, type Pins, principal, type Signed } from './proof.ts'

export type Venue = Pick<Endpoint,'key'|'rpc'|'verify'>

export async function identify(p: Pins, venue: Venue) {
  checkPins(p)
  check(venue.key === p.venue.key && await venue.verify() <= principal,'HOSTED_VENUE')
}

async function balances(p: Pins, venue: Venue) {
  const { channels } = record(await venue.rpc('list_channels',{ include_closed:false }))
  check(Array.isArray(channels) && channels.length === 1,'HOSTED_DEDICATED_CHANNEL')
  const c = record(channels[0])
  check(c.pubkey === p.trampoline && record(c.state).state_name === 'ChannelReady' && c.enabled === true &&
    c.is_public === false && c.is_one_way === false && c.funding_udt_type_script === null &&
    c.channel_id !== p.channel && typeof c.channel_outpoint === 'string' &&
    /^0x[0-9a-f]{72}$/.test(c.channel_outpoint),'HOSTED_CHANNEL')
  check(quantity(c.offered_tlc_balance) === 0n && quantity(c.received_tlc_balance) === 0n &&
    Array.isArray(c.pending_tlcs) && c.pending_tlcs.length === 0,'HOSTED_UNCLEARED_LOCKS')
  return {channel:hash(c.channel_id),outpoint:c.channel_outpoint,
    local:String(quantity(c.local_balance)),remote:String(quantity(c.remote_balance))}
}

export function identity(p: Pins) {
  return digest(JSON.stringify(['quorate.f17.v1',p.chain,p.venue.key,p.claim,p.tenant,p.root,p.payee,
    p.trampoline,p.receiptKey,p.channel,String(principal),String(maxFee)]))
}

export async function prepare(p: Pins, venue: Venue, a: Signed) {
  const expires = parseInvoice(a,await venue.rpc('parse_invoice',{ invoice:a.invoice }))
  check(expires > Date.now()+60_000,'HOSTED_INVOICE_EXPIRED')
  const before = await balances(p,venue)
  check(BigInt(before.local) >= principal+maxFee,'HOSTED_LIQUIDITY')
  const invoiceDigest = digest(a.invoice)
  const approval = digest(JSON.stringify([identity(p),a.hash,invoiceDigest,before,expires]))
  return {approval,invoiceDigest,before,expires}
}

export function dispatch(a: Signed) {
  return { invoice:a.invoice,target_pubkey:a.payee,amount:hex(principal),payment_hash:a.hash,
    max_fee_amount:hex(maxFee),trampoline_hops:[a.trampoline],max_parts:'0x1' }
}

export async function inspect(p: Pins, venue: Venue, paymentHash: string, before: Awaited<ReturnType<typeof balances>>) {
  const raw = await venue.rpc('get_payment',{ payment_hash:hash(paymentHash) })
  if (raw === null) return {status:'Missing'}
  const result = record(raw)
  const status = result.status
  const fee = quantity(result.fee)
  check(result.payment_hash === paymentHash && typeof status === 'string' &&
    ['Created','Inflight','Success','Failed'].includes(status) && fee <= maxFee,'HOSTED_PAYER_PROOF')
  if (status !== 'Success') {
    check(result.payment_preimage == null,'HOSTED_CONFLICT')
    return {status}
  }
  verifySecret(result.payment_preimage,{ hash:paymentHash,from:'V',to:p.tenant,amount:principal })
  const after = await balances(p,venue)
  check(after.channel === before.channel && after.outpoint === before.outpoint &&
    BigInt(before.local) - BigInt(after.local) === principal + fee &&
    BigInt(after.remote) - BigInt(before.remote) === principal + fee,'HOSTED_VENUE_BALANCE')
  return {status,fee:String(fee),after}
}
