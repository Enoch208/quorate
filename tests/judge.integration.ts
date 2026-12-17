import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Play, Receipt } from '../apps/web/lib/live.ts'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { identities, type Profile } from '../apps/web/server/payments/config.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { deskAccess } from '../apps/web/server/phone/desk-access.ts'
import { visitorAccess } from '../apps/web/server/phone/visitor.ts'
import { fixture, origin } from './judge-fixture.ts'
import { db, reconnect } from './temporary-db.ts'

const start = { action: 'start' }
const choice = ({ id, version }: Receipt, limit = '7.20'): Play => ({ action: 'join', id, version, limit })

function visitor(p: Profile) {
  let cookie = ''
  const send = async (input?: object) => {
    const { view, setCookie } = await visitorAccess(db, p, origin)(null, cookie, input)
    if (setCookie) cookie = setCookie
    return view
  }
  const read = async (input?: object) => {
    const { current, receipt } = await send(input)
    assert(current && receipt)
    return { current, receipt }
  }
  return { read, send, handle: () => cookie }
}

test('the visitor can only start and choose a limit for their own game, with no captain or venue commands', async t => {
  const { p, drain } = await fixture(t)
  assert.throws(() => deskAccess(db, p, origin))
  const visit = visitorAccess(db, p, origin)
  assert((await visit(null)).view.available)
  const player = visitor(p)
  const { receipt } = await player.read(start)
  const { id, version } = receipt
  await assert.rejects(player.send(choice(receipt)), /nine teammates/)
  await drain(id)
  const prepared = await player.read()
  assert(prepared.receipt.canJoin)
  const join = choice(prepared.receipt)
  await assert.rejects(visit(null, '', join), Problem)
  await assert.rejects(visit(id, player.handle()), Problem)
  await assert.rejects(visit(null, player.handle(), join, 'P10'), Problem)
  for (const data of [{ action: 'login', code: 'judge code' }, { action: 'switch', role: 'P10' },
    { action: 'practiceLineup', game: id }, { ...join, limit: '9.01' }, { ...join, version }, { ...join, actor: 'V' },
    ...['close', 'grant', 'cancel', 'reject', 'confirm', 'claim', 'publish', 'leave'].map(action => ({ action, id, version }))])
    await assert.rejects(player.send(data), Problem)
  await player.send(join)
  await assert.rejects(player.send(join), Problem)
  assert.equal((await player.read()).receipt.limit, '7.20')
})

for (const [limit, release, unused] of [['7.20', '12.60', 14], ['9.00', '14.40', 16]] as const) {
  test(`the visitor chooses ${limit}, the venue receives 72.00 and all eleven balances return to their starting values`, async t => {
    const { p, w, drain } = await fixture(t)
    const player = visitor(p)
    const spectator = visitor(p)
    const balances = () => identities.map(actor => [...w.paid.values()].reduce((net, payment) =>
      net + (payment.to === actor ? payment.amount : payment.from === actor ? -payment.amount : 0n), 0n))
    const before = balances()
    const { receipt } = await player.read(start)
    const { id } = receipt
    assert.equal(w.holds.size, 0)
    assert.equal((await player.read()).current.players, 0)
    await drain(id)
    const nine = await player.read()
    assert.equal(nine.current.high, 7)
    assert.equal(nine.current.low, 2)
    assert.equal(nine.current.held, '77.40')
    assert.equal(nine.current.players, 9)
    assert.equal(w.holds.size, 23)
    assert(nine.receipt.canJoin)
    const waiting = await spectator.send()
    const deadline = new Date(nine.current.slot.deadline).toISOString().slice(11, 16)
    assert.equal(waiting.reason, `A game is running. Another player has until ${deadline} UTC to join. This page updates automatically.`)
    assert.equal(waiting.watching?.players, 9)
    assert(!waiting.receipt && !waiting.current && !JSON.stringify(waiting).includes(id))
    await assert.rejects(spectator.send(start), /game is running/)
    await assert.rejects(spectator.send(choice(nine.receipt)), Problem)
    const queued = await player.read(choice(nine.receipt, limit))
    assert.equal(queued.receipt.held, '0.00')
    assert.equal(queued.receipt.limit, limit)
    const step = () => tick(db, p, w.port, id)
    while ((await player.read()).current.state === 'open') assert(await step())
    assert.equal((await player.read()).receipt.held, limit)
    const settling = await spectator.send()
    assert.equal(settling.watching?.state, 'settling')
    assert.match(settling.reason ?? '', /Waiting for the holds and refunds to clear.*updates automatically/)
    if (limit === '7.20') {
      const blind = { ...w.port, async observe(): Promise<never> { throw new Error('Readback unavailable') } }
      const held = w.holds.size
      for (let i = 0; i < held; i++) assert(await tick(db, p, blind, id))
      assert.equal(w.paid.size, 10)
      assert.equal(w.released.size, unused)
      const uncertain = await player.read()
      assert.equal(uncertain.current.collected, '0.00')
      assert.equal(uncertain.current.released, '0.00')
      assert(uncertain.current.issue && !uncertain.current.booked)
      const later = Date.now() + 6000
      t.mock.method(Date, 'now', () => later)
    }
    while (!(await player.read()).current.booked) assert(await step())
    const booked = await player.read()
    assert.equal(booked.current.collected, '72.00')
    assert.equal(booked.current.released, release)
    assert.equal(booked.receipt.paid, '7.20')
    assert.equal(booked.receipt.proofs.filter(item => item.status === 'Paid' && item.verifiedAt && item.receiver === 'Paid').length, 10)
    assert.equal(booked.receipt.proofs.filter(item => item.status === 'Released' && item.verifiedAt && item.receiver === 'Cancelled').length, unused)
    assert.equal(w.holds.size, 0)
    assert.equal(w.released.size, unused)
    assert.equal(w.paid.size, 10)
    assert(await step())
    assert.equal((await spectator.send()).watching?.owed, '72.00')
    await assert.rejects(spectator.send(start), /game is running/)
    await drain(id)
    const result = await player.read()
    assert(result.current.complete)
    assert.equal(result.current.refunded, '72.00')
    assert.equal(result.receipt.received, '7.20')
    assert.equal(result.receipt.owed, '0.00')
    assert.equal(result.receipt.proofs.filter(item => item.status === 'Received' && item.hash && item.verifiedAt).length, 10)
    assert.equal(w.paid.size, 20)
    assert.deepEqual(balances(), before)
    assert.equal(w.holds.size, 0)
    const postings = await db`SELECT account,sum(amount) AS net FROM q_postings WHERE game=${id} GROUP BY account`
    assert.equal(postings.length, 11)
    assert(postings.every(row => BigInt(row.net) === 0n))
    const events = await db`SELECT command,actor FROM q_journal WHERE game=${id} AND actor<>'worker' ORDER BY revision`
    assert.deepEqual(events.slice(0, 7).map(r => [r.command, r.actor]), [
      ['create', 'P01'], ['grant', 'V'], ['practiceLineup', 'P01'], ['join', 'P10'], ['close', 'P01'], ['confirm', 'V'], ['cancel', 'V'],
    ])
    assert.equal(events.filter(r => r.command === 'claim').length, 10)
    assert((await spectator.send()).available)
    const again = await spectator.read(start)
    assert.notEqual(again.receipt.id, id)
    assert.equal((await player.read()).receipt.id, id)
    assert(!JSON.stringify(await player.send()).includes(again.receipt.id))
    await drain(again.receipt.id)
    assert((await spectator.read()).receipt.canJoin)
  })
}

test('two anonymous starts race for one game and the UTC cap survives cancellation and restart', async t => {
  const { p, drain } = await fixture(t, 1)
  const results = await Promise.allSettled([visitor(p).send(start), visitor(p).send(start)])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const lost = results.find(result => result.status === 'rejected')
  assert(lost && lost.status === 'rejected')
  assert.match(lost.reason.message, /game is running/)
  const [g] = await load(db, p)
  await drain(g.id)
  t.mock.method(Date, 'now', () => Date.parse(g.slot.deadline))
  await drain(g.id)
  t.mock.restoreAll()
  await reconnect()
  const next = visitor(p)
  const capped = await next.send()
  assert(!capped.available && !capped.watching)
  assert.match(capped.reason ?? '', /midnight UTC/)
  await assert.rejects(next.send(start), /midnight UTC/)
  await db`UPDATE q_journal SET recorded=date_trunc('day',now(),'UTC')-interval '1 second'
    WHERE game=${g.id} AND revision=0`
  assert((await next.send()).available)
  await next.send(start)
  assert.equal((await load(db, p)).length, 2)
})

test('one shannon short at P10 or P09 refuses publication before spending the daily allowance', async t => {
  const { p, available, checked } = await fixture(t, 1)
  const player = visitor(p)
  assert((await player.send()).available && !checked.size)
  for (const actor of ['P10', 'P09']) {
    available.set(actor, 899_999_999n)
    await assert.rejects(player.send(start), /9\.00 test CKB available/)
    assert.equal((await load(db, p)).length, 0)
    available.set(actor, 900_000_000n)
  }
  assert((await player.send(start)).receipt)
  assert.deepEqual(checked, new Set(identities))
})

test('closing the browser before choosing a limit releases all 23 holds at the deadline', async t => {
  const { p, drain, w } = await fixture(t)
  const { receipt, current } = await visitor(p).read(start)
  await drain(receipt.id)
  const next = visitor(p)
  t.mock.method(Date, 'now', () => Date.parse(current.slot.deadline))
  assert(await tick(db, p, w.port, receipt.id))
  assert.equal((await next.send()).watching?.state, 'unfilled')
  await drain(receipt.id)
  assert.equal(w.released.size, 23)
  assert.equal(w.paid.size, 0)
  assert.equal((await next.send()).previous?.released, '77.40')
  assert((await next.send()).available)
})

test('closing the browser after joining still allows all ten refunds without another request', async t => {
  const { p, drain, w } = await fixture(t)
  const player = visitor(p)
  const { receipt } = await player.read(start)
  await drain(receipt.id)
  await player.send(choice((await player.read()).receipt))
  await drain(receipt.id)
  assert.equal(w.paid.size, 20)
  assert.equal(w.holds.size, 0)
  assert((await visitor(p).send()).available)
})
