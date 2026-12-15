import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { mandateDraft, mandatePayload } from '../apps/web/lib/mandate.ts'
import { dates, money, type WeeklyCommand, type WeeklyTerms } from '../apps/web/lib/weekly.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { recordTrigger, sendStanding } from '../apps/web/server/payments/standing-send.ts'
import { reserve } from '../apps/web/server/payments/work.ts'
import { load, revise, tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const owner = 'P02'
const terms: WeeklyTerms = {
  mode: 'auto', first: '2099-03-07', from: '16:00', to: '18:00', limit: '8.00', monthly: '32.00',
}
const days = dates(terms.first)
const start = (i: number) => Date.parse(`${days[i]}T15:00:00Z`)

async function setup(t: TestContext, reusedWallet?: string) {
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

test('standing worker blocks altered terms and manual spending, reserves once and releases after signed revocation', async t => {
  const { p, signed, save, view, drain, ids, w } = await setup(t)
  const first = await signed('save', { terms })
  const bad = { ...first, data: { ...first.data, terms: { ...terms, monthly: '100.00' } } }
  await assert.rejects(save(bad), /signed weekly/)
  await assert.rejects(service(db, { ...p, standing: undefined }, owner, ids[0], first), /dedicated/)
  await assert.rejects(service(db, p, owner, ids[0], { action: 'join', version: 2, id: ids[0], limit: '8.00' }), /signed weekly/)
  await save(first)
  await assert.rejects(save(first), /schedule changed/)
  await Promise.all([tick(db, p, w.port, ids[0]), tick(db, p, w.port, ids[0])])
  await drain()
  assert.equal((await view()).held, '8.00')
  assert.equal(w.calls.size, 2)
  const [proof] = await db`SELECT count(*) AS n FROM q_standing_dispatches WHERE game=${ids[0]} AND dispatched_at IS NOT NULL`
  assert.equal(Number(proof.n), 2)
  await save(await signed('revoke'))
  await reconnect()
  await drain()
  assert.equal((await view()).released, '8.00')
  assert.equal(w.holds.size, 0)
  t.mock.timers.setTime(start(1))
  await drain(1)
  assert.equal(w.calls.size, 2)
  assert.equal((await load(db, p, ids[1]))[0].attempts.length, 0)
})

test('a signed pause between issuance and dispatch releases the invoice without a debit', async t => {
  const { p, signed, save, view, drain, ids, w } = await setup(t)
  await save(await signed('save', { terms }))
  await tick(db, p, w.port, ids[0])
  await save(await signed('pause'))
  await drain()
  assert.equal(w.calls.size, 0)
  assert.equal((await view()).paid, '0.00')
  await save(await signed('resume'))
  await drain()
  assert.equal(w.calls.size, 0)
})

for (const failure of [false, true]) {
  const expected = failure ? '15.20' : '22.40'
  test(`F10 auto-join signs once, respects a skipped week and settles ${expected} over six weeks`, async t => {
    const { p, signed, save, view, drain, ids, w } = await setup(t)
    await save(await signed('save', { terms }))
    await save(await signed('skip', { date: days[4] }))
    const amounts = ['7.20', '8.00', '0.00', '0.00', '0.00', failure ? '0.00' : '7.20']
    for (const [i, id] of ids.entries()) {
      t.mock.timers.setTime(start(i))
      const others = [9, 8, 7, 6, 0, failure ? 8 : 9][i]
      for (const player of players.filter(actor => actor !== owner).slice(0, others)) {
        const limit = i === 1 ? '8.00' : '7.20'
        await service(db, p, player, id, { action: 'join', id, limit, version: (await view(i, player)).version })
      }
      await drain(i)
      const v = await view(i, 'P01')
      assert.equal((await view(i)).held, i === 4 ? '0.00' : '8.00')
      await service(db, p, 'P01', id, { action: 'close', id, version: v.version })
      if (i === 5) await save(await signed('revoke'))
      await drain(i)
      const venue = await view(i, 'V')
      if (venue.canConfirm) await service(db, p, 'V', id, { action: 'confirm', id, version: venue.version })
      assert.equal((await view(i)).paid, amounts[i])
      assert.equal(w.holds.size, 0)
    }
    const [row] = await db`SELECT sum(principal) AS paid FROM q_payments WHERE payer=${owner} AND game IN ${db(ids)}`
    assert.equal(BigInt(row.paid), money(expected))
    const info = (await service(db, p, owner, null)).weekly?.statement
    assert(info)
    assert.equal(info.versions.at(-1)?.status, 'revoked')
    assert.deepEqual(info.occurrences.map(entry => entry.paid), amounts.filter((_, i) => i !== 4))
    assert(info.occurrences.every(entry => entry.outstanding === '0.00' && entry.held === '0.00'))
    assert(!JSON.stringify(info).includes('code-P02'))
    assert.equal((await service(db, p, 'P03', ids[0])).weekly?.statement, undefined)
  })
}

for (const fault of ['revoke', 'signature', 'worker', 'expired', 'replay']) {
  test(`F14 dispatch gate rejects ${fault} on an already issued weekly trigger`, async t => {
    const { p, signed, save, ids, w } = await setup(t)
    const id = ids[0]
    await save(await signed('save', { terms: { ...terms, limit: '7.20' } }))
    await tick(db, p, w.port, id)
    const issued = await revise(db, p.pool, id, 'worker', 'reserve', async (g, tx) => {
      const job = reserve(g, p, Date.now())
      assert(job?.op === 'send')
      await recordTrigger(tx, p, g, job)
      return job
    })
    assert(issued)
    const job = issued.value
    if (fault === 'revoke') await save(await signed('revoke'))
    if (fault === 'signature') await db`UPDATE q_standing_dispatches SET signature='bad' WHERE game=${id}`
    if (fault === 'worker') await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
    if (fault === 'expired') t.mock.timers.setTime(start(0) + 16000)
    if (fault === 'replay') {
      const result = await sendStanding(db, p, id, w.port, job)
      assert.equal(result.evidence?.status, 'held')
    }
    const result = await sendStanding(db, p, id, w.port, job)
    assert.equal(result.denied, true)
    assert.equal(w.calls.size, fault === 'replay' ? 1 : 0)
    const rows = await db`SELECT hash FROM q_standing_dispatches WHERE game=${id} AND dispatched_at IS NOT NULL`
    assert.equal(rows.length, w.calls.size)
  })
}

test('F18 two groups race for the same field while the signed player joins another game', async t => {
  const { p, signed, save, view, ids, w, drain } = await setup(t)
  await save(await signed('save', { terms: { ...terms, monthly: '8.00' } }))
  const competing = (minute: string) => {
    const inventory = {
      mode: 'operator' as const, resource: `Other ${p.pool.slice(0, 8)}`, timeZone: 'UTC',
      practice: true, endsAt: `${days[0]}T18:${minute}:00Z`,
    }
    const slot = { ...p.slot, inventory, startsAt: `${days[0]}T17:${minute}:00Z`, deadline: `${days[0]}T16:00:00Z` }
    return { ...p, inventory, slot }
  }
  const games = await Promise.all(['10', '20'].map(async minute => {
    const config = competing(minute)
    const { game } = await service(db, config, 'P01', null, { action: 'create' })
    assert(game)
    return () => service(db, config, 'V', game.id, {
      action: 'grant', id: game.id, version: game.version, calendarReference: `Other-${minute}`, attested: true,
    })
  }))
  const results = await Promise.allSettled([...games.map(grant => grant()), tick(db, p, w.port, ids[0])])
  assert.equal(results[2].status, 'fulfilled')
  assert.equal(results.slice(0, 2).filter(r => r.status === 'fulfilled').length, 1)
  const failed = results.find(r => r.status === 'rejected')
  assert.match(failed?.reason?.message ?? '', /overlapping/)
  await drain()
  t.mock.timers.setTime(start(1))
  await drain(1)
  assert.equal((await view()).held, '8.00')
  assert.equal((await view(1)).held, '0.00')
  assert.equal(w.calls.size, 2)
  const { weekly } = await service(db, p, owner, ids[1])
  assert.equal(weekly?.months[0].remaining, '0.00')
  assert(weekly?.decisions?.some(item => item.reason.includes('budget')))
})

test('F22 interrupted reviewer payment stays scoped to the original profile and wallet', async t => {
  const first = await setup(t)
  const second = await setup(t, first.p.nodes[owner].key)
  await first.save(await first.signed('save', { terms }))
  await tick(db, first.p, first.w.port, first.ids[0])
  const [interrupted] = await load(db, first.p, first.ids[0])
  assert(interrupted.attempts[0].address)
  await assert.rejects(second.save(await second.signed('save', { terms })), /different registration/)
  await assert.rejects(service(db, second.p, 'P01', first.ids[0], {
    action: 'cancel', id: first.ids[0], version: interrupted.version,
  }))
  assert.deepEqual(await load(db, second.p, first.ids[0]), [])
  const other = await service(db, second.p, owner, second.ids[0])
  assert.equal(other.weekly?.statement?.occurrences.length, 0)
  await reconnect()
  await first.drain()
  assert.equal((await first.view()).held, '8.00')
  assert(first.w.calls.has(interrupted.attempts[0].hash))
  assert.equal(second.w.calls.size, 0)
})
