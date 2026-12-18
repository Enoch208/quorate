import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import type { Profile } from '../../apps/web/server/payments/config.ts'
import type { FiberPort, Observation, Transfer } from '../../apps/web/server/payments/port.ts'
import type { wallets } from '../wallet-fixture.ts'

export type Fault = 'before-collection' | 'lost-reply' | 'three-refunds'
type Call = { op: 'committed' | 'ready' } | { op: 'observe' | 'cancel' | 'invoice'; args: [Transfer] } |
  { op: 'send' | 'settle'; args: [Transfer, string] }

export async function runWorker(p: Profile, id: string, w: ReturnType<typeof wallets>, fault?: Fault) {
  const { PGHOST, PGUSER, PGPORT } = process.env
  assert(PGHOST?.startsWith('/tmp/quorate-pg-'))
  const child = fork(new URL('./worker.ts', import.meta.url), [], {
    serialization: 'advanced', execArgv: [], env: { NODE_ENV: 'test', PGHOST, PGUSER, PGPORT },
  })
  let interrupted = false
  let failure: unknown
  const reads = new Set<string>()
  const stop = () => {
    assert(child.kill('SIGKILL'))
    interrupted = true
  }
  const serve = async (call: Call) => {
    const port: FiberPort = w.port
    let reply: string | Observation | undefined
    switch (call.op) {
      case 'committed':
        if (fault === 'three-refunds' && w.paid.size === 29) return stop()
        break
      case 'ready':
        break
      case 'settle':
        if (fault === 'before-collection') return stop()
        await port.settle(...call.args)
        if (fault === 'lost-reply') return stop()
        break
      case 'send':
        await port.send(...call.args)
        break
      case 'observe':
        reads.add(call.args[0].hash)
        reply = await port.observe(...call.args)
        break
      case 'invoice':
        reply = await port.invoice(...call.args)
        break
      case 'cancel':
        throw new Error('Unexpected cancellation in a fully funded fixture.')
    }
    child.send(reply ?? true)
  }
  const exit = once(child, 'exit')
  child.on('message', (call: Call) => {
    serve(call).catch(error => {
      failure = error
      child.kill('SIGKILL')
    })
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
  try {
    child.send({ p, id })
    const [code, signal] = await exit
    if (failure) throw failure
    assert.equal(interrupted, !!fault)
    assert.equal(signal, fault ? 'SIGKILL' : null)
    assert.equal(code, fault ? null : 0)
    return reads
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
  }
}
