import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { dates, money, type WeeklyTerms } from '../apps/web/lib/weekly.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

const terms: WeeklyTerms = {
  mode: 'ask', first: '2099-03-07', from: '16:00', to: '19:00', limit: '8.00', monthly: '24.00',
}
const days = dates(terms.first)
const captain = 'P01'
const actor = 'P02'

async function schedule(t: TestContext) {
  const clock = (week: number) => Date.parse(`${days[week]}T15:00:00Z`)
  t.mock.timers.enable({ apis: ['Date'], now: clock(0) })
  const p = profile()
  p.slot.venue = p.pool
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const ids: string[] = []
  for (const date of days) {
    p.slot = { ...p.slot, startsAt: `${date}T17:00:00Z`, deadline: `${date}T16:00:00Z` }
    const { game } = await service(db, p, captain, null, { action: 'create' })
    assert(game)
    ids.push(game.id)
  }
  const saved = await service(db, p, actor, null, {
    action: 'weekly', operation: 'save', version: 0, data: { context: ids[0], terms },
  })
  assert.deepEqual(saved.weekly?.weeks.flatMap(week => week.matches.map(m => m.id)), ids)
  assert.equal(w.calls.size, 0)
  function occurrence(i: number) {
    t.mock.timers.setTime(clock(i))
    const id = ids[i]
    const view = async (who = actor) => {
      const { game } = await service(db, p, who, id)
      assert(game)
      return game
    }
    const join = async (who: string, limit: string) => {
      const { version, weeklyVersion } = await view(who)
      return service(db, p, who, id, { action: 'join', id, version, weeklyVersion, limit })
    }
    const decide = async (action: 'close' | 'confirm') => {
      const who = action === 'close' ? captain : 'V'
      return service(db, p, who, id, { action, id, version: (await view(who)).version })
    }
    const drain = async () => {
      for (let step = 0; step < 150; step++) if (!await tick(db, p, w.port, id)) return
      assert.fail('An occurrence did not reach a stable state.')
    }
    return { id, view, join, decide, drain }
  }
  return { p, w, ids, occurrence }
}

for (const fault of [false, true]) {
  const total = fault ? '15.20' : '22.40'
  test(`F10 six individually approved weeks reconcile to ${total} test CKB`, async t => {
    const { p, w, ids, occurrence } = await schedule(t)
    const paid = ['7.20', '8.00', '0.00', '0.00', '0.00', fault ? '0.00' : '7.20']
    const released = ['0.80', '0.00', '8.00', '8.00', '0.00', fault ? '8.00' : '0.80']
    const sizes = [10, 9, 8, 7, 0, 10]
    const rates = ['7.20', '8.00', '9.00', '9.00', '', '7.20']
    const hashes = new Set<string>()
    for (const [i, count] of sizes.entries()) {
      const { id, view, join, decide, drain } = occurrence(i)
      assert.equal((await view()).weeklyCeiling, '8.00')
      assert.equal((await load(db, p, id))[0].attempts.length, 0)
      await assert.rejects(join(actor, '9.00'), /up to 8.00/)
      if (i === 4) {
        const sends = w.calls.size
        await service(db, p, actor, id, {
          action: 'weekly', operation: 'skip', version: 1, data: { context: id, date: days[i] },
        })
        await reconnect()
        await assert.rejects(join(actor, '8.00'), /skipped/)
        await decide('close')
        await drain()
        assert.equal(w.calls.size, sends)
        assert.equal((await load(db, p, id))[0].attempts.length, 0)
        continue
      }
      if (fault && i === 5) w.failures.add('P10')
      for (const who of players.slice(0, count)) await join(who, who === actor ? '8.00' : rates[i])
      await drain()
      const held = await view()
      assert.equal(held.held, '8.00')
      assert.equal(held.paid, '0.00')
      assert.equal(held.count, count - (fault && i === 5 ? 1 : 0))
      assert.equal(held.price, paid[i] === '0.00' ? null : paid[i])
      for (const proof of held.proofs) {
        assert(proof.hash && !hashes.has(proof.hash))
        hashes.add(proof.hash)
      }
      if (i === 2 || i === 3) {
        t.mock.timers.setTime(Date.parse(held.deadline) - 1000)
        await drain()
        t.mock.timers.setTime(Date.parse(held.deadline))
      } else await decide('close')
      await drain()
      if (paid[i] !== '0.00') await decide('confirm')
      const final = await view()
      assert.equal(final.state, paid[i] === '0.00' ? 'unfilled' : 'booked')
      assert.equal(final.paid, paid[i])
      assert.equal(final.released, released[i])
      assert.equal(final.held, '0.00')
      assert.equal(w.holds.size, 0)
      for (const proof of final.proofs) {
        assert(proof.hash && proof.verifiedAt)
        assert(proof.status === 'Paid' ? w.paid.has(proof.hash) : w.released.has(proof.hash))
      }
    }
    await reconnect()
    const plan = (await service(db, p, actor, null)).weekly
    assert(plan)
    assert.deepEqual(plan.weeks.map(week => week.matches[0].paid), paid)
    assert.deepEqual(plan.weeks.map(week => week.matches[0].released), released)
    assert.deepEqual(plan.weeks.filter(week => week.skipped).map(week => week.date), [days[4]])
    assert.equal(plan.months.reduce((sum, month) => sum + money(month.paid), 0n), money(total))
    assert(plan.months.every(month => month.reserved === '0.00' && money(month.remaining) + money(month.paid) === money(terms.monthly)))
    const [ledger] = await db`SELECT sum(principal) AS amount FROM q_payments WHERE payer=${actor} AND game IN ${db(ids)}`
    assert.equal(BigInt(ledger.amount), money(total))
  })
}

test('F14 revocation rejects old and unversioned approvals while existing settlement reconciles once', async t => {
  const { p, w, ids, occurrence } = await schedule(t)
  const first = occurrence(0)
  for (const player of players) await first.join(player, '7.20')
  await first.drain()
  await first.decide('close')
  assert.equal((await first.view()).state, 'settling')
  const next = (await service(db, p, actor, ids[1])).game
  assert(next)
  const old = { action: 'join' as const, id: next.id, version: next.version, limit: '7.20', weeklyVersion: next.weeklyVersion }
  assert.equal(old.weeklyVersion, 1)
  await service(db, p, actor, null, { action: 'weekly', operation: 'revoke', version: 1, data: { context: null } })
  await reconnect()
  await first.drain()
  await first.decide('confirm')
  await first.drain()
  assert.equal((await first.view()).paid, '7.20')
  assert.equal(w.paid.size, 10)
  const second = occurrence(1)
  await assert.rejects(service(db, p, actor, next.id, old), /schedule changed/)
  await assert.rejects(service(db, p, actor, next.id, { ...old, weeklyVersion: undefined }), /schedule changed/)
  await assert.rejects(service(db, p, actor, null, {
    action: 'weekly', operation: 'save', version: 1, data: { context: first.id, terms },
  }), /schedule changed/)
  await second.drain()
  assert.equal((await load(db, p, second.id))[0].attempts.length, 0)
  assert.equal(w.calls.size, 10)
  const review = await second.view()
  assert.equal(review.weeklyVersion, 2)
  assert.equal(review.canJoin, true)
  await second.join(actor, '7.20')
  assert.equal((await load(db, p, second.id))[0].attempts.length, 1)
})
