import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import type { Slot } from '../apps/web/lib/testnet.ts'
import { digest, identities, type Profile } from '../apps/web/server/payments/config.ts'
import type { FiberPort, Observation, Transfer } from '../apps/web/server/payments/port.ts'

export function profile(): Profile & { slot: Slot } {
  const codes = Object.fromEntries(identities.map(id => [id, digest(`code-${id}`)]))
  const key = randomBytes(32)
  const nodes = Object.fromEntries(identities.map(id => [id, { url: '', key: digest(id) }]))
  const now = Date.now()
  const slot = {
    venue: 'Test fixture',
    deadline: new Date(now + 3600000).toISOString(),
    startsAt: new Date(now + 7200000).toISOString(),
    total: '72.00',
  }
  return { codes, nodes, slot, key, pool: digest(key.toString('hex')), database: '' }
}

export function wallets() {
  const holds = new Map<string, Transfer>()
  const paid = new Map<string, Transfer>()
  const released = new Set<string>()
  const calls = new Set<string>()
  const failures = new Set<string>()
  const port: FiberPort = {
    async ready(from, to) {
      if (failures.has(from) || failures.has(to)) throw new Error('Offline')
    },
    async invoice(t) {
      return `test-only/${t.hash}`
    },
    async send(t, invoice, authorise) {
      if (authorise) await authorise()
      assert.equal(invoice, `test-only/${t.hash}`)
      assert(!calls.has(t.hash))
      calls.add(t.hash)
      holds.set(t.hash, t)
    },
    async observe(t): Promise<Observation> {
      if (paid.has(t.hash)) return { status: 'paid', sender: 'Success', receiver: 'Paid', fee: 0n }
      if (released.has(t.hash)) return { status: 'released', sender: 'Failed', receiver: 'Cancelled', fee: 0n }
      if (holds.has(t.hash))
        return { status: 'held', sender: 'Inflight', receiver: 'Received', marginMs: 9600000, fee: 0n }
      return { status: 'unknown', sender: 'Unknown', receiver: 'Unknown', fee: 0n }
    },
    async cancel(t) {
      assert(!paid.has(t.hash))
      released.add(t.hash)
      holds.delete(t.hash)
    },
    async settle(t, secret) {
      assert.equal(
        `0x${createHash('sha256')
          .update(Buffer.from(secret.slice(2), 'hex'))
          .digest('hex')}`,
        t.hash,
      )
      assert(holds.has(t.hash))
      holds.delete(t.hash)
      paid.set(t.hash, t)
    },
  }
  const snapshot = async () => {
    const net = [...paid.values()].reduce((sum, t) => (t.to === 'V' ? sum + t.amount : sum - t.amount), 0n)
    const balance = (amount: bigint) => ({
      local: 20000000000n + amount,
      remote: 20000000000n - amount,
      offered: 0n,
      received: 0n,
    })
    return { channelId: 'test', outpoint: 'test', sender: balance(-net), receiver: balance(net) }
  }
  return { port: { ...port, snapshot }, paid, released, holds, calls, failures }
}
