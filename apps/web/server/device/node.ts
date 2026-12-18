import type { Fiber } from '@nervosnetwork/fiber-js'

export type Session = { actor?: string; peer: string; venue: string; chain: string; pinned: string | null; phoneOrigin?: string }
type Credentials = { actor?: string; key: CryptoKey; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer; auth: string }

export function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error('Wallet check failed.')
}

export async function post<T>(path: string, data: unknown): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(10000) })
  ensure(response.ok)
  return response.json()
}

function openVault() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('quorate-device-v1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('keys')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function pairingSeat(code: string) {
  const { available, actor } = await post<{ available: boolean; actor?: string }>('/available', { code })
  ensure(available && (actor === undefined || /^P(0[1-9]|10)$/.test(actor)))
  return actor
}

async function credentials(code?: string) {
  const db = await openVault()
  try {
    const stored = await new Promise<Credentials | undefined>((resolve, reject) => {
      const read = db.transaction('keys').objectStore('keys').get('testnet')
      read.onsuccess = () => resolve(read.result)
      read.onerror = () => reject(read.error)
    })
    if (stored) return stored
    ensure(!localStorage.getItem('identity') && code)
    const actor = await pairingSeat(code)
    const sdk = '/sdk.js'
    const { randomSecretKey } = await import(sdk) as typeof import('@nervosnetwork/fiber-js')
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const bytes = new Uint8Array([...randomSecretKey(), ...randomSecretKey()])
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)
    bytes.fill(0)
    const auth = [...crypto.getRandomValues(new Uint8Array(32))].map(n => n.toString(16).padStart(2, '0')).join('')
    const pair = { key, iv, data, auth, actor }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('keys', 'readwrite', { durability: 'strict' })
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.objectStore('keys').add(pair, 'testnet')
    })
    return pair
  } finally {
    db.close()
  }
}

export async function hasVault() {
  const db = await openVault()
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const req = db.transaction('keys').objectStore('keys').count('testnet')
      req.onsuccess = () => resolve(req.result === 1)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

export async function start(code?: string) {
  await credentials(code)
  // Require a successful readback of the non-extractable key before pairing.
  const { key, iv, data, auth, actor } = await credentials()
  const session = await post<Session>('/session', { auth, code, actor })
  const { peer, venue, chain, pinned, phoneOrigin } = session
  ensure(actor === session.actor && (actor === undefined || /^P(0[1-9]|10)$/.test(actor)))
  ensure(chain === '0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606')
  ensure(peer.startsWith(`/dns4/${location.hostname}/tcp/${location.port || 443}/wss/p2p/`))
  if (actor) ensure(phoneOrigin === 'https://www.usequorate.xyz' && phoneOrigin !== location.origin)
  else if (phoneOrigin) {
    const url = new URL(phoneOrigin)
    ensure(url.protocol === 'https:' && url.origin === phoneOrigin && url.hostname === location.hostname && url.origin !== location.origin)
  }
  const sdk = '/sdk.js'
  const { Fiber } = await import(sdk) as typeof import('@nervosnetwork/fiber-js')
  const node = new Fiber()
  const config = node.getDefaultConfig('testnet', 'https://testnet.ckbapp.dev/')
    .replace(/ {2}bootnode_addrs:[\s\S]*? {2}chain: testnet/, '  bootnode_addrs: []\n  chain: testnet')
  ensure(config.includes('bootnode_addrs: []'))
  const bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data))
  try {
    await node.start(config, bytes.slice(0, 32), bytes.slice(32), undefined, 'error', '/quorate-v1')
  } finally {
    bytes.fill(0)
  }
  const info = await node.nodeInfo()
  ensure(info.version === '0.11.0-rc2' && info.chain_hash === chain && (!pinned || info.pubkey === pinned))
  const fingerprint = [venue, info.pubkey, ...(actor ? [actor] : [])].join('/')
  ensure((!pinned && !localStorage.getItem('identity')) || localStorage.getItem('identity') === fingerprint)
  localStorage.setItem('identity', fingerprint)
  const connected = async () => (await node.listPeers()).peers.some(p => p.pubkey === venue)
  async function verifyPeer() {
    ensure(localStorage.getItem('identity') === fingerprint)
    if (await connected()) return
    try {
      await node.connectPeer({ address: peer, save: false })
    } catch (error) {
      if (!await connected()) throw error
    }
    for (let n = 0; n < 30; n++) {
      if (await connected()) return
      await new Promise(r => setTimeout(r, 500))
    }
    throw new Error('Peer offline.')
  }
  async function renew() {
    const current = await post<Session>('/session', { auth, actor })
    ensure(current.actor === actor && current.chain === chain && current.peer === peer && current.venue === venue && current.pinned === info.pubkey &&
      current.phoneOrigin === phoneOrigin && localStorage.getItem('identity') === fingerprint)
  }
  await verifyPeer()
  await post('/identity', { pubkey: info.pubkey, script: info.default_funding_lock_script })
  return { node, venue, actor, pubkey: info.pubkey, phoneOrigin, renew, verifyPeer }
}

// The control socket can observe evidence and request a refund invoice. Spending
// and opening channels are deliberately absent from this interface.
export async function observe(node: Fiber, method: string, params: Record<string, string>) {
  if (method === 'node_info') {
    const { version, pubkey, chain_hash, tlc_min_value } = await node.nodeInfo()
    return { version, pubkey, chain_hash, tlc_min_value }
  }
  if (method === 'list_channels') return node.listChannels({ include_closed: false })
  if (method === 'parse_invoice') {
    ensure(params.invoice.startsWith('fibt'))
    return node.parseInvoice({ invoice: params.invoice })
  }
  if (method === 'new_invoice') {
    const { amount, payment_preimage } = params
    ensure(/^0x[a-f0-9]{64}$/.test(payment_preimage) && BigInt(amount) > 0n && BigInt(amount) <= 900000000n)
    const input = { amount, payment_preimage, currency: 'Fibt', hash_algorithm: 'sha256', expiry: '0x258',
      final_expiry_delta: '0x927c00', allow_mpp: false, allow_trampoline_routing: false }
    return node.newInvoice(input as Parameters<Fiber['newInvoice']>[0])
  }
  const payment_hash = params.payment_hash as `0x${string}`
  ensure(/^0x[a-f0-9]{64}$/.test(payment_hash))
  try {
    if (method === 'get_invoice') return await node.getInvoice({ payment_hash })
    ensure(method === 'get_payment')
    const { status, fee, payment_hash: actual } = await node.getPayment({ payment_hash })
    return { status, fee, payment_hash: actual }
  } catch (error) {
    const message = String(error)
    if (method === 'get_payment' && message.includes('Payment session not found') && message.includes(payment_hash)) return null
    if (method === 'get_invoice' && message.includes('invoice not found')) return null
    throw error
  }
}
