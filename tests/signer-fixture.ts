import { randomBytes } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import type { SignerConfig } from '../apps/web/server/signer/config.ts'
import { walletLink, type WalletRequest } from '../apps/web/server/signer/request.ts'

const key = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const hex = (n: number) => `0x${n.toString(16)}`

async function ports() {
  const held = [createServer(), createServer()]
  try {
    return await Promise.all(held.map(server => new Promise<number>((resolve, reject) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') return reject(new Error('port'))
        resolve(address.port)
      })
    })))
  } finally {
    for (const server of held) server.close()
  }
}

export async function rig(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'quorate-device-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'wallet.json')
  const [port, gatewayPort] = await ports()
  const config: SignerConfig = {
    actor: 'P10', port, gatewayPort, gatewayToken: randomBytes(32).toString('hex'), pairingCode: randomBytes(16).toString('hex'),
    player: { key, url: 'http://127.0.0.1:9011/', token: randomBytes(32).toString('hex') },
    venue: { key: `03${key.slice(2)}`, url: 'http://127.0.0.1:9012/' },
  }
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 })
  const now = Date.now()
  const origin = `http://127.0.0.1:${port}`
  const request: WalletRequest = {
    actor: 'P10', game: randomBytes(24).toString('hex'), hash: `0x${randomBytes(32).toString('hex')}`, until: now + 300000,
    invoice: 'fibt7200000001testonly', payee: config.venue.key, amount: '7.20', limit: '7.20', late: false,
    slot: {
      venue: 'Quorate test pitch', total: '72.00', startsAt: new Date(now + 7200000).toISOString(),
      deadline: new Date(now + 3600000).toISOString(),
    },
  }
  const make = (overrides?: Partial<WalletRequest>) =>
    walletLink(origin, config.gatewayToken, { ...request, ...overrides })
  const link = make().split('#')[1]
  const attrs = [
    { expiry_time: '0x258' }, { feature: [] }, { final_htlc_minimum_expiry_delta: hex(9_600_000) },
    { hash_algorithm: 'sha256' }, { payee_public_key: config.venue.key },
  ]
  const invoice = {
    currency: 'Fibt', amount: hex(720_000_000), signature: '0a'.repeat(104),
    data: { payment_hash: request.hash, timestamp: hex(now), attrs },
  }
  const state = { sent: false, ambiguous: false, calls: 0, chain: testnetChain, anonymous: false, rejection: -32999 }
  let incoming: Record<string, unknown> | undefined
  const fetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url !== config.player.url && url !== config.venue.url) return fetch(url, init)
    const payer = url === config.player.url
    const { jsonrpc, id, method, params } = JSON.parse(String(init.body))
    if (payer && !state.anonymous && new Headers(init.headers).get('Authorization') !== `Bearer ${config.player.token}`) {
      return Response.json({ jsonrpc, id, error: { code: state.rejection, message: 'unauthorised' } })
    }
    const ok = (result: unknown) => Response.json({ jsonrpc, id, result })
    const missing = (message: string) => Response.json({ jsonrpc, id, error: { code: -32000, message } })
    if (method === 'node_info') return ok({
      version: '0.11.0-rc2', chain_hash: state.chain, pubkey: payer ? key : config.venue.key, tlc_min_value: '0x0',
    })
    if (method === 'list_channels') return ok({ channels: [{
      channel_id: `0x${'ab'.repeat(32)}`, channel_outpoint: `0x${'cd'.repeat(36)}`, state: { state_name: 'ChannelReady' },
      pubkey: payer ? config.venue.key : key, is_public: false, is_one_way: false, enabled: true, funding_udt_type_script: null,
      local_balance: hex(2_000_000_000), remote_balance: hex(2_000_000_000), offered_tlc_balance: '0x0',
      received_tlc_balance: '0x0', pending_tlcs: [],
    }] })
    if (payer && method === 'new_invoice') {
      incoming = {
        invoice: { ...invoice, amount: params[0].amount, data: { ...invoice.data, payment_hash: params[0].payment_hash } },
        invoice_address: 'fibt1800000001testonly', status: 'Open',
      }
      return ok(incoming)
    }
    if (payer && method === 'settle_invoice' && incoming) {
      incoming.status = 'Paid'
      return ok({})
    }
    if (method === 'get_invoice' && payer) return incoming ? ok(incoming) : missing('invoice not found')
    if (method === 'get_invoice') return ok({
      invoice_address: request.invoice, invoice, status: 'Open',
    })
    if (method === 'parse_invoice') return ok({ invoice })
    if (method === 'send_payment') {
      state.calls++
      if (!payer || params[0].amount !== invoice.amount || params[0].payment_hash !== request.hash ||
        params[0].max_fee_amount !== '0x0' || params[0].invoice !== request.invoice ||
        params[0].target_pubkey !== config.venue.key) throw new Error('bad transfer')
      state.sent = true
      if (state.ambiguous) throw new Error('response lost')
    }
    if (method === 'get_payment' || method === 'send_payment') return state.sent
      ? ok({ payment_hash: request.hash, status: 'Inflight', fee: '0x0' })
      : missing(`InvalidParameter: Payment session not found: PaymentSessionKey { payment_hash: Hash256(${request.hash}), upstream_tlc_key: None }`)
    throw new Error('unexpected method')
  })
  return { dir, file, config, state, origin, link, request, make, invoice }
}
