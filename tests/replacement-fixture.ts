import assert from 'node:assert/strict'
import type { ReplacementCommand } from '../apps/web/lib/replacement.ts'
import { command, createGame, render } from '../apps/web/server/payments/booking.ts'
import { decode, encode } from '../apps/web/server/payments/journal.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { profile, wallets } from './wallet-fixture.ts'

type Action = ReplacementCommand['action'] | 'join' | 'leave' | 'close' | 'confirm' | 'reject' | 'claim' | 'cancel'

export async function booked(count = 9, interactive = false) {
  const p = profile()
  p.nodes.P11 = { url: '', key: 'test-substitute' }
  if (interactive) p.walletOrigin = 'http://127.0.0.1:18222'
  const wallet = wallets()
  const g = createGame(p, 'P01')
  const act = (actor: string, action: Action, limit?: string, version = g.version) => {
    command(p, g, actor, { id: g.id, version, action, limit }, true)
    g.version++
  }
  const view = (actor: string) => render(g, actor, Date.now(), true)
  const drain = async (now = Date.now()) => {
    for (let i = 0; i < 180; i++) {
      const job = reserve(g, p, now)
      if (!job) return
      assert.notEqual(job.op, 'approval')
      const result = await dispatch(wallet.port, p, job)
      assert(!result.failure)
      finish(g, job, result, now)
      Object.assign(g, decode(encode(g)))
    }
    assert.fail('Unexpected payment loop')
  }
  for (let i = 1; i <= 8; i++) act(`P0${i}`, 'join', '9.00')
  await drain()
  act('P01', 'close')
  await drain()
  act('V', 'confirm')
  if (count === 9) {
    act('P09', 'join', '8.00')
    await drain()
    act('V', 'confirm')
  }
  assert.equal(view('V').count, count)
  return { p, g, wallet, act, view, drain }
}
