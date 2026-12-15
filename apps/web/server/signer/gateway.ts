import { football } from '@quorate/domain'
import { verifySecret } from '../fiber/invoice.ts'
import { check, endpoint, hash, hex, quantity, record } from '../fiber/rpc.ts'
import type { SignerConfig } from './config.ts'
import type { Journal } from './journal.ts'

type Params = Record<string, unknown>

function fields(params: Params, ...names: string[]) {
  check(Object.keys(params).length === names.length && names.every(name => Object.hasOwn(params, name)), 'GATEWAY_FIELDS')
}

function absent(method: 'get_payment' | 'get_invoice', paymentHash: string) {
  const session = `PaymentSessionKey { payment_hash: Hash256(${paymentHash}), upstream_tlc_key: None }`
  const message = method === 'get_invoice' ? 'invoice not found' : `InvalidParameter: Payment session not found: ${session}`
  return { error: { code: -32000, message } }
}

export function gateway(config: SignerConfig, journal: Journal) {
  const player = endpoint(config.player)

  async function execute(method: unknown, p: Params) {
    if (method === 'node_info') {
      fields(p)
      const { pubkey, chain_hash, version, tlc_min_value } = await player.identity()
      return { result: { pubkey, chain_hash, version, tlc_min_value } }
    }
    await player.verify()
    if (method === 'list_channels') {
      fields(p, 'include_closed')
      check(p.include_closed === false, 'GATEWAY_FIELDS')
      return { result: await player.rpc(method, { include_closed: false }) }
    }
    if (method === 'parse_invoice') {
      fields(p, 'invoice')
      check(typeof p.invoice === 'string' && p.invoice.startsWith('fibt') && p.invoice.length < 32768, 'GATEWAY_ASSET')
      return { result: await player.rpc(method, { invoice: p.invoice }) }
    }
    const paymentHash = hash(p.payment_hash)
    if (method === 'get_payment' || method === 'get_invoice') {
      fields(p, 'payment_hash')
      const raw = await player.rpc(method, { payment_hash: paymentHash })
      if (raw === null) return absent(method, paymentHash)
      if (method === 'get_payment') {
        const { payment_hash, status, fee } = record(raw)
        return { result: { payment_hash, status, fee } }
      }
      check(record(record(raw).invoice).currency === 'Fibt', 'GATEWAY_ASSET')
      return { result: raw }
    }
    if (method === 'new_invoice') {
      fields(p, 'payment_hash', 'amount', 'currency', 'hash_algorithm', 'expiry', 'final_expiry_delta',
        'allow_mpp', 'allow_trampoline_routing')
      const principal = quantity(p.amount)
      check(principal > 0n && principal <= football[2].share && p.currency === 'Fibt' && p.hash_algorithm === 'sha256'
        && p.expiry === hex(600n) && p.final_expiry_delta === hex(9_600_000n) && p.allow_mpp === false &&
        p.allow_trampoline_routing === false, 'GATEWAY_REFUND')
      const previous = journal.incoming(paymentHash)
      const existing = await player.rpc('get_invoice', { payment_hash: paymentHash })
      check(!existing || previous === String(principal), 'GATEWAY_REFUND')
      journal.register(paymentHash, principal)
      return { result: await player.rpc(method, p) }
    }
    if (method === 'cancel_invoice' || method === 'settle_invoice') {
      const amount = journal.incoming(paymentHash)
      check(typeof amount === 'string', 'GATEWAY_REFUND')
      if (method === 'cancel_invoice') fields(p, 'payment_hash')
      else {
        fields(p, 'payment_hash', 'payment_preimage')
        verifySecret(p.payment_preimage, { amount: BigInt(amount), hash: paymentHash, from: 'V', to: config.actor })
      }
      return { result: await player.rpc(method, p) }
    }
    throw new Error('GATEWAY_METHOD')
  }
  return async (body: Params) => {
    const { method, id, params, jsonrpc } = body
    check(jsonrpc === '2.0' && typeof id === 'string' && id.length <= 128 && Array.isArray(params) &&
      params.length === (method === 'node_info' ? 0 : 1), 'GATEWAY_ENVELOPE')
    try {
      return { id, jsonrpc, ...await execute(method, params.length ? record(params[0]) : {}) }
    } catch {
      return { id, jsonrpc, error: { code: -32000, message: 'Wallet operation unavailable' } }
    }
  }
}
