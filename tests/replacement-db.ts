import assert from 'node:assert/strict'
import type { ReplacementCommand } from '../apps/web/lib/replacement.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

type Action = ReplacementCommand['action'] | 'join' | 'close' | 'confirm' | 'reject' | 'claim' | 'cancel'

export async function fixture(offered = true) {
  const p = profile()
  const w = wallets()
  p.slot.venue += p.pool.slice(0, 10)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  await service(db, p, 'P01', null, { action: 'create' })
  const [game] = await load(db, p)
  const { id } = game
  const view = async (actor: string) => {
    const { game } = await service(db, p, actor, id)
    assert(game)
    return game
  }
  const act = async (actor: string, action: Action, limit?: string, revision?: number) => {
    const version = revision ?? (await view(actor)).version
    await service(db, p, actor, id, { action, limit, version, id })
  }
  const scan = (code: string) => service(db, p, 'V', id, { action: 'attendance', game: id, request: { method: 'scan', code } })
  const drain = async () => {
    for (let i = 0; i < 200; i++) if (!await tick(db, p, w.port, id)) return
    assert.fail('Payment loop')
  }
  for (const player of players.slice(0, 9)) await act(player, 'join', '8.00')
  await drain()
  await act('P01', 'close')
  await drain()
  await act('V', 'confirm')
  const pass = (await view('P02')).admission
  assert(pass?.role === 'player' && pass.pass)
  if (offered) {
    await act('P02', 'requestReplacement')
    await act('P10', 'waitForSeat')
  }
  return { p, act, view, scan, code: pass.pass.code, drain, id }
}
