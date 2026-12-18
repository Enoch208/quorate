import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { WebSocket } from 'ws'
import { check, hash, quantity, record } from '../fiber/rpc.ts'
import { match } from '../signer/request.ts'
import { verifySecret } from '../fiber/invoice.ts'
import { football } from '@quorate/domain'

type Pending = { done: (result: unknown) => void; fail: () => void }

export function bridge() {
  let active: WebSocket | undefined
  const pending = new Map<string, Pending>()
  function connect(socket: WebSocket) {
    if (active) return socket.close(4001)
    active = socket
    let responsive = true
    socket.on('pong', () => { responsive = true })
    const heartbeat = setInterval(() => {
      if (!responsive || socket.readyState !== 1) return socket.terminate()
      responsive = false
      socket.ping()
    }, 10_000)
    socket.on('message', raw => {
      try {
        const message = raw.toString()
        if (/^check:[a-f0-9-]{36}$/.test(message)) return socket.send(message)
        const { id, result, error } = record(JSON.parse(message))
        check(typeof id === 'string')
        const item = pending.get(id)
        if (error) item?.fail()
        else item?.done(result)
      } catch {
        socket.close(4002)
      }
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      clearInterval(heartbeat)
      active = undefined
      for (const job of pending.values()) job.fail()
    })
  }
  function ask(method: string, params: unknown) {
    const socket = active
    check(socket?.readyState === 1 && pending.size < 40, 'DEVICE_OFFLINE')
    return new Promise<unknown>((resolve, reject) => {
      const id = randomUUID()
      function clear() {
        clearTimeout(timeout)
        pending.delete(id)
      }
      const job = {
        done: (value: unknown) => { clear(); resolve(value) },
        fail: () => { clear(); reject(new Error('Device unavailable')) },
      }
      const timeout = setTimeout(job.fail, 4200)
      pending.set(id, job)
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  return { connect, ask, close: () => active?.terminate() }
}

export function approvedCall(method: string, raw: unknown, actor = 'P10') {
  const p = record(raw)
  if (method === 'node_info') return {}
  if (method === 'list_channels') return { include_closed: false }
  if (method === 'parse_invoice') {
    check(typeof p.invoice === 'string' && p.invoice.startsWith('fibt') && p.invoice.length < 32768)
    return { invoice: p.invoice }
  }
  if (method === 'get_invoice' || method === 'get_payment') return { payment_hash: hash(p.payment_hash) }
  check(method === 'new_invoice' && p.currency === 'Fibt' && p.hash_algorithm === 'sha256')
  const amount = quantity(p.amount)
  check(amount > 0n && amount <= football[2].share && quantity(p.expiry) === 600n &&
    quantity(p.final_expiry_delta) === 9600000n && typeof p.payment_preimage === 'string')
  verifySecret(p.payment_preimage, { from: 'V', to: actor, amount, hash: hash(p.payment_hash) })
  return {
    currency: 'Fibt', amount: p.amount, expiry: p.expiry, final_expiry_delta: p.final_expiry_delta,
    payment_preimage: p.payment_preimage, hash_algorithm: 'sha256', allow_mpp: false, allow_trampoline_routing: false,
  }
}

export function gateway(link: ReturnType<typeof bridge>, db: DatabaseSync, token: string, actor = 'P10') {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    try {
      check(!req.headers.origin && match(req.headers.authorization ?? '', `Bearer ${token}`))
      const status = /^\/decision\/(0x[0-9a-f]{64})$/.exec(req.url ?? '')
      if (req.method === 'GET' && status) {
        const result = db.prepare('SELECT decision FROM decisions WHERE hash=?').get(status[1])
        res.end(JSON.stringify({ status: result?.decision ?? 'pending' }))
        return
      }
      check(req.method === 'POST' && req.url === '/')
      let text = ''
      for await (const part of req) {
        text += part
        check(text.length < 65536)
      }
      const { id, method, params } = record(JSON.parse(text))
      check(typeof id === 'string' && typeof method === 'string' && Array.isArray(params))
      const args = approvedCall(method, params[0] ?? {}, actor)
      const value = await link.ask(method, args)
      if (value === null && (method === 'get_payment' || method === 'get_invoice')) {
        const hash = params[0].payment_hash
        const message = method === 'get_invoice' ? 'invoice not found' :
          `InvalidParameter: Payment session not found: PaymentSessionKey { payment_hash: Hash256(${hash}), upstream_tlc_key: None }`
        res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message } }))
        return
      }
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: value }))
    } catch {
      res.writeHead(403).end()
    }
  })
}
