import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { mandateDraft, mandatePayload } from '../apps/web/lib/mandate.ts'
import type { WeeklyCommand } from '../apps/web/lib/weekly.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { runTeam, weeklyPractice, weeklySummary } from '../apps/web/server/pilot/weekly.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const actor = 'P02'

async function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2099-03-07T15:00:00Z') })
  const p = profile()
  const w = wallets()
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const approvalKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
  p.standing = { actor, origin: 'https://weekly.example', approvalKey }
  p.nodes[actor] = { key: p.pool, url: 'standing://private' }
  p.inventory = { mode: 'operator', practice: true, resource: p.pool, timeZone: 'UTC', endsAt: '2099-03-07T18:00:00Z' }
  p.slot = { ...p.slot, venue: 'Weekly practice', inventory: p.inventory }
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const id = await weeklyPractice(db, p)
  const view = () => service(db, p, actor, id)
  const approve = async (operation: 'save' | 'revoke' = 'save', limit = '7.20') => {
    const { weekly } = await view()
    assert(weekly?.defaults && weekly.agent && weekly.source && weekly.challenge)
    const terms = { ...weekly.defaults, mode: 'auto' as const, limit, monthly: limit }
    const command: WeeklyCommand = {
      action: 'weekly', operation, version: weekly.version,
      data: operation === 'save' ? { context: id, terms } : { context: id },
    }
    const rule = mandateDraft(weekly.rule ?? {
      ...weekly.source, ...terms, version: 0, recordedAt: '', status: 'active', skipped: [],
    }, command)
    const payload = mandatePayload(weekly.agent, rule, operation, weekly.challenge)
    const signature = sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    command.data.approval = { challenge: weekly.challenge, signature, code: 'code-P02' }
    await service(db, p, actor, id, command)
  }
  const drain = async () => {
    for (let i = 0; i < 120; i++) if (!await tick(db, p, w.port, id)) return
    throw new Error('Worker did not finish.')
  }
  const book = async () => {
    let finished = false
    const command = runTeam(db, p, id, 'BOOK').finally(() => { finished = true })
    const worker = async () => {
      for (let i = 0; i < 250 && !finished; i++) {
        await drain()
        await wait(10)
      }
      if (!finished) await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
    }
    await Promise.all([command, worker()])
  }
  return { p, id, w, approve, drain, view, book }
}

test('practice owner books ten verified shares, cancels and leaves P02 to claim on the phone', async t => {
  const { p, id, w, approve, drain, view, book } = await fixture(t)
  assert.equal(await weeklyPractice(db, p), id)
  assert.equal((await weeklySummary(db, p, id)).canBook, false)
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
  await approve()
  await drain()
  assert.equal((await view()).game?.held, '7.20')
  assert.equal(w.calls.size, 1)
  assert.equal((await weeklySummary(db, p, id)).canBook, true)
  await book()
  assert.equal((await view()).game?.totals.paid, '72.00')
  assert.equal((await weeklySummary(db, p, id)).canCancel, true)
  assert.equal(w.calls.size, 10)
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
  await approve('revoke')
  const attempts = await Promise.allSettled([runTeam(db, p, id, 'CANCEL'), runTeam(db, p, id, 'CANCEL')])
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1)
  const [cancelled] = await load(db, p, id)
  assert.equal(cancelled.attempts.length, 19)
  assert.equal((await weeklySummary(db, p, id)).canCancel, false)
  await drain()
  const { game } = await view()
  assert(game?.canClaim && game.state === 'cancelled')
  assert.equal(game.owed, '7.20')
  assert.equal(game.received, '0.00')
  assert.equal(game.totals.received, '64.80')
  await service(db, p, actor, id, { action: 'claim', id, version: game.version })
  await drain()
  assert.equal((await view()).game?.totals.received, '72.00')
  assert.equal(w.calls.size, 20)
  assert.equal(w.holds.size, 0)
})

test('weekly practice refuses other slots, phone signers, missing pins, inactive workers and revoked rules', async t => {
  const { p, id, approve, drain, w } = await fixture(t)
  assert(p.inventory)
  for (const q of [
    { ...p, standing: undefined }, { ...p, walletOrigin: 'https://wallet.example' },
    { ...p, operatorDesk: true }, { ...p, slot: { ...p.slot, venue: 'Another slot' } },
    { ...p, inventory: { ...p.inventory, practice: false } },
    { ...p, standing: { actor, origin: 'https://weekly.example' } },
  ]) await assert.rejects(weeklyPractice(db, q))
  await assert.rejects(weeklySummary(db, p, 'f'.repeat(48)))
  await approve()
  await drain()
  await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
  await assert.rejects(weeklyPractice(db, p))
  assert.equal((await weeklySummary(db, p, id)).canBook, false)
  await db`UPDATE q_workers SET ready=true WHERE pool=${p.pool}`
  await approve('revoke')
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
  assert.equal((await load(db, p, id))[0].engine.players.length, 1)
  assert.equal(w.calls.size, 1)
})

test('a higher weekly limit cannot be used for the single-slice practice booking', async t => {
  const { p, id, approve, drain, view } = await fixture(t)
  await approve('save', '8.00')
  await drain()
  assert.equal((await view()).game?.held, '8.00')
  assert.equal((await weeklySummary(db, p, id)).canBook, false)
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
})

test('a conflicting final actor rolls the entire prepared roster back before any team debit', async t => {
  const { p, id, approve, drain, w } = await fixture(t)
  await approve()
  await drain()
  const { weekly } = await service(db, p, 'P10', id)
  assert(weekly?.defaults)
  await service(db, p, 'P10', id, {
    action: 'weekly', operation: 'save', version: 0, data: { context: id, terms: weekly.defaults },
  })
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
  const [game] = await load(db, p, id)
  assert.deepEqual(game.engine.players.map(person => person.id), [actor])
  assert.equal(game.attempts.length, 1)
  assert.equal(w.calls.size, 1)
})

test('a lost refund reply reconciles on its original hash and cannot create another claim', async t => {
  const { p, id, approve, drain, w, view, book } = await fixture(t)
  await approve()
  await drain()
  await book()
  const send = w.port.send
  let interrupted = ''
  w.port.send = async (...args) => {
    await send(...args)
    if (!interrupted) {
      interrupted = args[0].hash
      throw new Error('Simulated missing reply')
    }
  }
  await runTeam(db, p, id, 'CANCEL')
  await drain()
  assert(interrupted && w.calls.has(interrupted))
  assert.equal(w.calls.size, 19)
  assert.equal((await view()).game?.totals.owed, '14.40')
  await assert.rejects(runTeam(db, p, id, 'CANCEL'))
  t.mock.timers.setTime(Date.now() + 6000)
  await drain()
  assert.equal((await view()).game?.totals.owed, '7.20')
  assert.equal((await view()).game?.canClaim, true)
  assert(w.paid.has(interrupted))
  assert.equal(w.calls.size, 19)
  assert.equal((await load(db, p, id))[0].attempts.length, 19)
})

async function interrupted(t: TestContext) {
  const f = await fixture(t)
  const { p, id, approve, drain } = f
  await approve()
  await drain()
  const before = await weeklySummary(db, p, id)
  const stopped = assert.rejects(runTeam(db, p, id, 'BOOK'))
  for (let i = 0; i < 100; i++) {
    if ((await load(db, p, id))[0].attempts.length === 10) break
    await wait(10)
  }
  await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
  await stopped
  assert.equal((await weeklySummary(db, p, id)).canBook, false)
  await reconnect()
  await db`UPDATE q_workers SET ready=true, heartbeat=now() WHERE pool=${p.pool}`
  const after = await weeklySummary(db, p, id)
  assert.notEqual(before.gameStatus, after.gameStatus)
  assert.match(after.gameStatus, /^Resume booking/)
  return f
}

for (const state of ['open', 'settling', 'funded']) {
  test(`fresh owner review resumes ${state} on the ten original payment hashes`, async t => {
    const { p, id, drain, view, w, book } = await interrupted(t)
    const hashes = (await load(db, p, id))[0].attempts.map(a => a.hash)
    if (state !== 'open') {
      await drain()
      const game = (await view()).game
      assert(game)
      await service(db, p, 'P01', id, { id, action: 'close', version: game.version })
      if (state === 'settling') await tick(db, p, w.port, id)
      else await drain()
    }
    assert.equal((await view()).game?.state, state)
    assert.equal((await weeklySummary(db, p, id)).canBook, true)
    await book()
    assert.deepEqual((await load(db, p, id))[0].attempts.map(a => a.hash), hashes)
    assert.equal(w.calls.size, 10)
    assert.equal((await view()).game?.state, 'booked')
    assert.equal((await view()).game?.totals.paid, '72.00')
  })
}

test('interrupted booking refuses an altered team journal or a revoked owner approval', async t => {
  const { p, id, approve, w } = await interrupted(t)
  await db`UPDATE q_journal SET actor='P03' WHERE game=${id} AND command='join' AND actor='P10'`
  assert.equal((await weeklySummary(db, p, id)).canBook, false)
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
  await db`UPDATE q_journal SET actor='P10' WHERE game=${id} AND revision=(
    SELECT max(revision) FROM q_journal WHERE game=${id} AND command='join')`
  assert.equal((await weeklySummary(db, p, id)).canBook, true)
  await approve('revoke')
  await assert.rejects(runTeam(db, p, id, 'BOOK'))
  assert.equal(w.calls.size, 1)
})
