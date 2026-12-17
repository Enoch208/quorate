import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { identify, identities, login, type Profile, switchRole } from '../apps/web/server/payments/config.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { deskAccess } from '../apps/web/server/phone/desk-access.ts'
import { fixture, origin } from './judge-fixture.ts'
import { db, reconnect } from './temporary-db.ts'

function session(p: Profile) {
  const access = deskAccess(db, p, origin)
  let cookie = ''
  let actor = ''
  const send = async (input?: object, id: string | null = null) => {
    const result = await access(id, cookie, input, actor)
    if (result.setCookie) cookie = result.setCookie
    actor = result.view.actor ?? ''
    return result.view
  }
  const read = async (id: string, input?: object) => {
    const { game } = await send(input, id)
    assert(game)
    return game
  }
  const enter = () => send({ action: 'login', code: 'judge code' })
  const publish = async () => {
    const { offer } = await enter()
    assert(offer)
    const { game } = await send({ action: 'publish', offer })
    assert(game)
    return game
  }
  const role = (role: string, id: string) => read(id, { action: 'switch', role })
  const prepare = async () => {
    const { id, version } = await publish()
    await role('V', id)
    await read(id, { action: 'grant', id, version, calendarReference: 'Judge practice', attested: true })
    const review = await role('P01', id)
    assert(review.practiceLineup)
    await read(id, { action: 'practiceLineup', game: id, version: review.version,
      approval: review.practiceLineup.approval, accepted: true })
    return id
  }
  return { send, read, enter, publish, role, prepare }
}

test('only the judge code switches to prepared P10, with the original expiry and strict actor checks', async t => {
  const { p } = await fixture(t)
  assert.equal(login(p, 'judge code'), null)
  assert.equal(login(p, 'code-P10', true), null)
  const captain = login(p, 'judge code', true)
  assert(captain)
  const tenth = switchRole(p, captain, 'P10', true)
  assert(tenth)
  assert.equal(identify(p, tenth, true), 'P10')
  assert.equal(identify(p, tenth), null)
  assert.equal(captain.split('.')[1], tenth.split('.')[1])
  assert.equal(switchRole(p, tenth, 'P11', true), null)
  const api = deskAccess(db, p, origin)
  assert.equal((await api(null)).view.judge, true)
  await assert.rejects(api(null, '', { action: 'login', code: 'code-V' }), Problem)
  const { view, setCookie } = await api(null, '', { action: 'login', code: 'judge code' })
  assert(setCookie && view.practiceDesk && view.judge)
  assert.equal(view.actor, 'P01')
  const command = { action: 'switch', role: 'P10' }
  await assert.rejects(api(null, setCookie, command, 'V'), Problem)
  await assert.rejects(api(null, setCookie, { ...command, extra: true }, 'P01'), Problem)
  const switched = await api(null, setCookie, command, 'P01')
  assert.equal(switched.view.actor, 'P10')
  assert.equal(switched.view.wallet, 'prepared')
  assert.notEqual(switched.setCookie, setCookie)
  assert.equal((await api(null, setCookie)).view.actor, null)
  assert.equal((await api(null, switched.setCookie, { action: 'logout' })).view.judge, true)
  assert.equal((await api(null, switched.setCookie)).view.actor, null)
})

for (const [limit, release, unused] of [['7.20', '12.60', 14], ['9.00', '14.40', 16]] as const) {
  test(`nine practice approvals and a judge limit of ${limit} collect 72.00 and release ${release} after readback`, async t => {
    const { p, w, drain } = await fixture(t)
    const first = session(p)
    const id = await first.prepare()
    assert.equal(w.holds.size, 0)
    assert.equal((await first.read(id)).count, 0)
    await drain(id)
    assert.equal(w.holds.size, 23)
    const player = await first.role('P10', id)
    assert.equal(player.count, 9)
    assert.equal(player.price, null)
    assert(player.canJoin)
    const join = { action: 'join', id, limit, version: player.version }
    await assert.rejects(first.send({ ...join, limit: '9.01' }), Problem)
    const queued = await first.read(id, join)
    assert.equal(queued.held, '0.00')
    assert.equal(queued.walletRequest, undefined)
    assert.equal(queued.limit, limit)
    const other = session(p)
    const waiting = await other.enter()
    assert.match(waiting.reason ?? '', /game is running.*try again in \d+ minutes/i)
    assert.deepEqual(waiting.running, { count: 9, pendingCount: 1, state: 'open' })
    assert(!JSON.stringify(waiting).includes(id))
    assert.equal((await other.send(undefined, id)).game, null)
    await assert.rejects(other.send({ action: 'cancel', id, version: queued.version }), /game is running/)
    await drain(id)
    assert.equal((await first.read(id)).held, limit)
    const captain = await first.role('P01', id)
    assert.equal(captain.count, 10)
    assert.equal(captain.price, '7.20')
    const closing = await first.read(id, { action: 'close', id, version: captain.version })
    assert.equal(closing.totals.paid, '0.00')
    assert.equal(closing.totals.released, '0.00')
    assert.equal((await other.send()).running?.state, 'settling')
    if (limit === '7.20') {
      const blind = { ...w.port, async observe(): Promise<never> { throw new Error('Readback unavailable') } }
      const held = w.holds.size
      for (let i = 0; i < held; i++) assert(await tick(db, p, blind, id))
      assert.equal(w.paid.size, 10)
      assert.equal(w.released.size, unused)
      const uncertain = await first.read(id)
      assert.equal(uncertain.totals.paid, '0.00')
      assert.equal(uncertain.totals.released, '0.00')
      const later = Date.now() + 6000
      t.mock.method(Date, 'now', () => later)
    }
    await drain(id)
    assert.equal((await other.send()).running?.state, 'funded')
    const funded = await first.role('V', id)
    assert(funded.canConfirm)
    const booked = await first.read(id, { action: 'confirm', id, version: funded.version })
    assert.equal(booked.state, 'booked')
    assert.equal(booked.totals.paid, '72.00')
    assert.equal(booked.totals.released, release)
    assert.equal(booked.proofs.filter(item => item.status === 'Paid' && item.verifiedAt && item.receiver === 'Paid').length, 10)
    assert.equal(booked.proofs.filter(item => item.status === 'Released' && item.verifiedAt && item.receiver === 'Cancelled').length, unused)
    assert.equal(w.holds.size, 0)
    assert.equal(w.released.size, unused)
    assert.equal(w.paid.size, 10)
    assert.equal((await first.role('P10', id)).paid, '7.20')
    await assert.rejects(other.send(undefined, id), Problem)
    const next = await other.send()
    assert(next.canCreate && !next.games.length)
    const again = await other.prepare()
    assert.notEqual(again, id)
    assert.equal((await first.read(id)).paid, '7.20')
    assert.equal((await first.role('V', id)).totals.released, release)
    await assert.rejects(first.send({ action: 'cancel', id: again, version: 3 }), /game is running/)
    const [ledger] = await db`SELECT sum(principal) AS collected FROM q_payments WHERE game=${id}`
    assert.equal(BigInt(ledger.collected), 7_200_000_000n)
  })
}

test('two simultaneous publications across separate desks share one game lock and the UTC budget survives restart', async t => {
  const { p } = await fixture(t, 1)
  const sessions = [session(p), session(p)]
  const views = await Promise.all(sessions.map(client => client.enter()))
  const offer = views[0].offer
  assert(offer && offer === views[1].offer)
  const results = await Promise.allSettled(sessions.map(client => client.send({ action: 'publish', offer })))
  const index = results.findIndex(result => result.status === 'fulfilled')
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const lost = results[1 - index]
  assert(lost.status === 'rejected')
  assert.match(lost.reason.message, /game is running/)
  const [g] = await load(db, p)
  await sessions[index].send({ action: 'cancel', id: g.id, version: g.version })
  await reconnect()
  const next = session(p)
  const capped = await next.enter()
  assert(!capped.canCreate && !capped.offer)
  assert.match(capped.reason ?? '', /midnight UTC/)
  await assert.rejects(next.send({ action: 'publish', offer: 'expired' }), /midnight UTC/)
  await db`UPDATE q_journal SET recorded=date_trunc('day',now(),'UTC')-interval '1 second'
    WHERE game=${g.id} AND revision=0`
  assert((await next.send()).canCreate)
  await next.publish()
  assert.equal((await load(db, p)).length, 2)
})

test('even one shannon short at P10 or P09 refuses publication before spending the daily allowance', async t => {
  const { p, available, checked } = await fixture(t, 1)
  const judge = session(p)
  const { offer } = await judge.enter()
  assert(offer && !checked.size)
  for (const actor of ['P10', 'P09']) {
    available.set(actor, 899_999_999n)
    await assert.rejects(judge.send({ action: 'publish', offer }), /9\.00 test CKB available/)
    assert.equal((await load(db, p)).length, 0)
    available.set(actor, 900_000_000n)
  }
  assert((await judge.send({ action: 'publish', offer })).game)
  assert.deepEqual(checked, new Set(identities))
})

test('a nine-player close releases 77.40 before another session can publish', async t => {
  const { p, drain, w } = await fixture(t)
  const judge = session(p)
  const id = await judge.prepare()
  await drain(id)
  const { version } = await judge.read(id)
  await judge.send({ action: 'close', id, version })
  const second = session(p)
  assert.equal((await second.enter()).running?.state, 'unfilled')
  await drain(id)
  assert.equal(w.released.size, 23)
  assert.equal(w.paid.size, 0)
  assert.equal((await judge.read(id)).totals.released, '77.40')
  assert((await second.send()).canCreate)
})
