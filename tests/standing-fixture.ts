import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import type { TestContext } from 'node:test'
import { mandateDraft, mandatePayload } from '../apps/web/lib/mandate.ts'
import { dates, type WeeklyCommand, type WeeklyTerms } from '../apps/web/lib/weekly.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { db } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

export const owner = 'P02'
export const terms: WeeklyTerms = {
  mode: 'auto', first: '2099-03-07', from: '16:00', to: '18:00', limit: '8.00', monthly: '32.00',
}
export const days = dates(terms.first)
export const start = (i: number) => Date.parse(`${days[i]}T15:00:00Z`)

export async function setup(t: TestContext, reusedWallet?: string) {
  if (!reusedWallet) t.mock.timers.enable({ apis: ['Date'], now: start(0) })
  const p = profile()
  p.nodes[owner].key = reusedWallet ?? p.pool
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const approvalKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
  p.standing = { actor: owner, approvalKey, origin: 'http://127.0.0.1:5934' }
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const ids: string[] = []
  for (const day of days) {
    p.inventory = { mode: 'operator', timeZone: 'UTC', resource: p.pool, practice: true, endsAt: `${day}T18:00:00Z` }
    p.slot = { ...p.slot, inventory: p.inventory, startsAt: `${day}T17:00:00Z`, deadline: `${day}T16:00:00Z` }
    const { game } = await service(db, p, 'P01', null, { action: 'create' })
    assert(game)
    await service(db, p, 'V', game.id, { action: 'grant', version: game.version, id: game.id,
      calendarReference: `Week-${day}`, attested: true })
    ids.push(game.id)
  }
  const signed = async (operation: WeeklyCommand['operation'], options: Partial<WeeklyCommand['data']> = {}) => {
    const { weekly } = await service(db, p, owner, ids[0])
    assert(weekly?.source && weekly.agent && weekly.challenge)
    const command: WeeklyCommand = {
      action: 'weekly', operation, version: weekly.version, data: { context: ids[0], ...options },
    }
    const rule = mandateDraft(weekly.rule ?? {
      ...weekly.source, ...terms, recordedAt: '', status: 'active', version: 0, skipped: [],
    }, command)
    const payload = mandatePayload(weekly.agent, rule, operation, weekly.challenge)
    const signature = sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    command.data.approval = { challenge: weekly.challenge, signature, code: 'code-P02' }
    return command
  }
  const save = (input: WeeklyCommand) => service(db, p, owner, ids[0], input)
  const view = async (i = 0, actor = owner) => {
    const { game } = await service(db, p, actor, ids[i])
    assert(game)
    return game
  }
  const drain = async (i = 0) => {
    for (let step = 0; step < 180; step++) if (!await tick(db, p, w.port, ids[i])) return
    throw new Error('Unfinished worker cycle.')
  }
  return { p, signed, save, view, drain, ids, w }
}
