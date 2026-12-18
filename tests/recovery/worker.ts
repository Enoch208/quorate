import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import type { Profile } from '../../apps/web/server/payments/config.ts'
import type { FiberPort } from '../../apps/web/server/payments/port.ts'
import { connect, load, tick } from '../../apps/web/server/payments/store.ts'

async function ask<T>(op: keyof FiberPort | 'committed', ...args: unknown[]): Promise<T> {
  assert(process.send)
  const reply = once(process, 'message')
  process.send({ op, args })
  const [value] = await reply
  return value
}

const port: FiberPort = {
  ready: (...args) => ask('ready', ...args),
  invoice: (...args) => ask('invoice', ...args),
  send: (transfer, address) => ask('send', transfer, address),
  observe: t => ask('observe', t),
  settle: (...args) => ask('settle', ...args),
  cancel: t => ask('cancel', t),
}

assert(process.send && process.env.PGHOST?.startsWith('/tmp/quorate-pg-'))
const [request] = await once(process, 'message')
const { p, id }: { p: Profile; id: string } = request
const db = connect('postgres:///postgres')
try {
  for (let n = 0; n < 200; n++) {
    if (await tick(db, p, port, id)) {
      await ask('committed')
      continue
    }
    const [g] = await load(db, p, id)
    if (!g.lease && g.engine.legs.every(l => l.status === 'paid')) break
    await wait(100)
  }
} finally {
  await db.end()
  process.disconnect()
}
