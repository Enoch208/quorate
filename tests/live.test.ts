import assert from 'node:assert/strict'
import { test } from 'node:test'
import { command, createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, guideToken, identify, identities, login, players, switchRole } from '../apps/web/server/payments/config.ts'
import { guideStep } from '../apps/web/server/payments/guide.ts'
import { progress, receipt } from '../apps/web/server/payments/live-view.ts'
import { finished } from '../apps/web/server/payments/practice.ts'
import { dispatch, finish, reserve } from '../apps/web/server/payments/work.ts'
import { visitorCommand } from '../apps/web/server/phone/visitor.ts'
import { profile, wallets } from './wallet-fixture.ts'

function game() {
  const p = profile()
  p.practiceDigest = digest('private')
  p.judge = { origin: 'https://live.usequorate.xyz', dailyGames: 5 }
  p.inventory = { mode: 'operator', practice: true, timeZone: 'UTC', resource: 'Pitch',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString() }
  p.slot.inventory = p.inventory
  const g = createGame(p, 'P01')
  g.judgeSession = digest(g.id)
  const w = wallets()
  const now = () => Date.now()
  const state = () => progress(g, true, now())
  const personal = () => receipt(g, true, now())
  const step = () => guideStep(g, true, now())
  const join = (actor: string, limit: string) => command(p, g, actor, { action: 'join', id: g.id, version: g.version, limit }, true)
  const setup = () => {
    assert.deepEqual(step(), { actor: 'V', action: 'grant' })
    command(p, g, 'V', { action: 'grant', calendarReference: 'Practice', attested: true, id: g.id, version: g.version }, true)
    assert(g.inventory)
    g.inventory.fence = '1'
    assert.deepEqual(step(), { actor: 'P01', action: 'practiceLineup' })
    for (const [index, actor] of players.slice(0, 9).entries()) join(actor, index < 7 ? '9.00' : '7.20')
  }
  const work = async (blind = false) => {
    const job = reserve(g, p, now())
    if (job) {
      const port = blind ? { ...w.port, async observe(): Promise<never> { throw new Error('No readback') } } : w.port
      finish(g, job, await dispatch(port, p, job), now())
      return job.op
    }
    const next = step()
    if (!next) return
    const { actor, action } = next
    assert(action !== 'grant' && action !== 'practiceLineup')
    command(p, g, actor, { action, id: g.id, version: g.version }, true)
    return action
  }
  const drain = async () => {
    for (let i = 0; i < 180; i++) if (!await work()) return
    throw new Error('Payments did not finish')
  }
  return { g, p, w, state, personal, step, join, setup, work, drain }
}

test('only a fresh start and a versioned limit are public actions', () => {
  const { p, g } = game()
  const token = guideToken(p, 'P01')
  assert.equal(identify(p, token, true), 'P01')
  assert.equal(identify(p, token), null)
  assert.equal(login(p, 'private', true), null)
  assert.equal(switchRole(p, token, 'V', true), null)
  const join = { action: 'join', id: g.id, version: g.version, limit: '8.00' }
  assert.deepEqual(visitorCommand(join), join)
  assert.deepEqual(visitorCommand({ action: 'start' }), { action: 'start' })
  for (const input of [null, [], { action: 'start', code: '' }, { action: 'login', code: 'private' },
    { action: 'switch', role: 'V' }, { ...join, role: 'P10' }, { ...join, limit: '9.01' }, { ...join, id: null },
    { ...join, version: 0 }, { ...join, version: '1' }, { ...join, limit: 8 }, { ...join, weeklyVersion: 1 }])
    assert.throws(() => visitorCommand(input), Problem)
})

for (const limit of ['7.20', '8.00', '9.00']) test(`choosing ${limit} restores every wallet through cancellation and claims`, async () => {
  const { setup, w, state, personal, join, drain, work, g } = game()
  const balances = () => identities.map(actor => [...w.paid.values()].reduce((net, t) =>
    net + (t.to === actor ? t.amount : t.from === actor ? -t.amount : 0n), 0n))
  const before = balances()
  setup()
  assert.equal(state().players, 0)
  await drain()
  assert.equal(state().players, 9)
  assert.equal(state().held, '77.40')
  assert.equal(personal().canJoin, true)
  join('P10', limit)
  assert.equal(personal().held, '0.00')
  while (g.engine.state === 'open') assert(await work())
  assert.equal(state().players, 10)
  assert.equal(state().collected, '0.00')
  for (let i = 0; i < 30 && !state().booked; i++) assert(await work())
  assert.equal(state().booked, true)
  assert.equal(state().collected, '72.00')
  assert.equal(personal().paid, '7.20')
  assert.equal(state().released, limit === '7.20' ? '12.60' : limit === '8.00' ? '13.40' : '14.40')
  assert.equal(await work(), 'cancel')
  assert.equal(state().owed, '72.00')
  assert.equal(state().complete, false)
  assert.equal(await work(), 'claim')
  await drain()
  assert.equal(state().complete, true)
  assert.equal(state().refunded, '72.00')
  assert.equal(personal().received, '7.20')
  assert.equal(w.paid.size, 20)
  assert.equal(w.holds.size, 0)
  assert.deepEqual(balances(), before)
  assert.equal(personal().proofs.filter(a => a.kind === 'compensation' && a.verifiedAt && a.hash).length, 10)
  assert.equal(JSON.stringify(state()).includes('0x'), false)
})

test('missing collection and release readbacks prevent confirmation and missing refund evidence blocks reuse', async t => {
  const { setup, state, join, drain, work, w, g } = game()
  setup()
  await drain()
  join('P10', '7.20')
  while (g.engine.state === 'open') assert(await work())
  for (let i = 0; i < 24; i++) assert(await work(true))
  assert.equal(w.paid.size, 10)
  assert.equal(w.released.size, 14)
  assert.equal(state().collected, '0.00')
  assert.equal(state().released, '0.00')
  assert(state().issue && !state().booked)
  let later = Date.now() + 6000
  t.mock.method(Date, 'now', () => later)
  for (let i = 0; i < 30 && !state().booked; i++) assert(await work())
  assert.equal(await work(), 'cancel')
  assert.equal(await work(), 'claim')
  assert.equal(await work(), 'invoice')
  assert.equal(await work(), 'send')
  assert.equal(await work(true), 'settle')
  assert.equal(w.paid.size, 11)
  assert.equal(state().refunded, '0.00')
  assert.equal(state().owed, '72.00')
  assert(!finished(g, later))
  later += 6000
  await drain()
  assert.equal(state().refunded, '72.00')
  assert.equal(w.paid.size, 20)
  assert(finished(g, later))
})

test('an abandoned lineup releases the holds at the deadline without collecting', async t => {
  const { g, setup, drain, state, w } = game()
  setup()
  await drain()
  t.mock.method(Date, 'now', () => Date.parse(g.slot.deadline))
  await drain()
  assert.equal(state().released, '77.40')
  assert.equal(state().collected, '0.00')
  assert.equal(state().booked, false)
  assert.equal(w.paid.size, 0)
  assert.equal(w.holds.size, 0)
  assert(state().complete)
})

test('a failed tenth collection returns the nine verified shares without showing a confirmed booking', async t => {
  const { g, setup, drain, join, work, state, personal, w } = game()
  setup()
  await drain()
  join('P10', '7.20')
  while (g.engine.state === 'open') assert(await work())
  const last = [...w.holds.values()].find(transfer => transfer.from === 'P10')
  assert(last)
  await w.port.cancel(last)
  await drain()
  assert.equal(state().booked, false)
  assert.equal(state().complete, false)
  assert.equal(state().collected, '64.80')
  assert.equal(personal().paid, '0.00')
  const later = Date.now() + 6000
  t.mock.method(Date, 'now', () => later)
  await drain()
  assert.equal(state().state, 'rejected')
  assert.equal(state().booked, false)
  assert.equal(state().complete, true)
  assert.equal(state().refunded, '64.80')
  assert.equal(state().refundCount, 9)
  assert.equal(personal().received, '0.00')
  assert.equal(personal().released, '7.20')
  assert.equal(w.holds.size, 0)
})
