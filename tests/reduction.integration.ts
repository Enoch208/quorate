import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportCsv, totals } from '../apps/web/lib/report.ts'
import type { Command } from '../apps/web/lib/testnet.ts'
import { createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, players } from '../apps/web/server/payments/config.ts'
import { lookupOffer, reduceOffer } from '../apps/web/server/payments/offers.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { reserve } from '../apps/web/server/payments/work.ts'
import { unpack, walletLink, type WalletRequest } from '../apps/web/server/signer/request.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function fixture(resource: string) {
  const p = profile()
  const w = wallets()
  p.operatorDesk = true
  p.nodes.P11 = { url: '', key: digest('P11') }
  p.codes.P11 = digest('code-P11')
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { startsAt, deadline, venue } = p.slot
  const endsAt = new Date(Date.parse(startsAt) + 3_600_000).toISOString()
  const input: Command = { action: 'offer', venue, deadline, resource, timeZone: 'UTC', startsAt, endsAt }
  const { offer, canReduce } = await service(db, p, 'V', null, input)
  assert(offer && canReduce)
  const reduction: Extract<Command, { action: 'reduce' }> = {
    action: 'reduce', offer, effectiveAt: null, floor: '60.00', attested: true,
  }
  const reduce = (effectiveAt: string | null = null) => service(db, p, 'V', null, { ...reduction, effectiveAt })
  const publish = (offer: string) => service(db, p, 'P01', null, { action: 'publish', offer })
  const open = async () => {
    const revised = await reduce()
    assert(revised.offer && revised.slot?.reduction)
    assert.notEqual(revised.offer, offer)
    assert.equal(revised.slot.total, '60.00')
    await assert.rejects(() => publish(offer), Problem)
    const { game, weekly } = await publish(revised.offer)
    assert(game && !weekly && !game.combine)
    const { id } = game
    await service(db, p, 'V', id, { action: 'grant', version: game.version, id, calendarReference: resource, attested: true })
    const view = async (actor: string, command?: Command) => {
      const next = (await service(db, p, actor, id, command)).game
      assert(next)
      return next
    }
    const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) =>
      view(actor, { id, action, version: (await view(actor)).version, limit })
    const drain = async () => {
      for (let i = 0; i < 250; i++) if (!(await tick(db, p, w.port, id))) return
      throw new Error('Payments did not settle.')
    }
    return { act, view, id, drain, slot: revised.slot }
  }
  return { open, p, w, offer, reduce, publish, reduction, input }
}

test('ten fresh holds settle 60, replacement stays at 6, cancellation reimburses the current roster', async () => {
  const { p, w, open, reduce } = await fixture('REDUCE-001')
  const { id, act, view, drain, slot } = await open()
  await assert.rejects(() => act('P01', 'join', '7.20'), Problem)
  const version = (await view('P01')).version
  await assert.rejects(() => view('P01', { action: 'combine', operation: 'start', game: id, version }), Problem)
  await assert.rejects(() => view('P01', { action: 'join', id, limit: '6.00', version, weeklyVersion: 1 }), Problem)
  for (const actor of players) await act(actor, 'join', '6.00')
  await drain()
  assert.equal(w.holds.size, 10)
  assert.equal((await view('P01')).price, '6.00')
  await act('P01', 'close')
  await drain()
  assert.equal((await view('V')).state, 'funded')
  assert.equal(w.paid.size, 10)
  assert([...w.paid.values()].every(t => t.amount === 600_000_000n && t.to === 'V'))
  const started = await act('V', 'confirm')
  assert(started.inventory?.review?.request)
  await view('V', { action: 'confirm', id, version: started.version, calendar: {
    request: started.inventory.review.request, hold: 'REDUCE-001', booking: 'REDUCE-001', attested: true,
  } })
  await reconnect()
  const report = (await service(db, p, 'V', id)).report
  assert(report)
  assert.equal(totals(report.bookings).net, 6_000_000_000n)
  assert.equal(report.bookings[0].reduction?.revision, slot.reduction?.revision)
  assert.match(reportCsv(report, { basis: 'service', from: '', to: '' }), /"72.00","60.00"/)
  await assert.rejects(reduce, Problem)
  await act('P01', 'requestReplacement')
  await act('P11', 'waitForSeat')
  await assert.rejects(() => act('P11', 'acceptReplacement', '7.20'), Problem)
  await act('P11', 'acceptReplacement', '6.00')
  await drain()
  await act('V', 'confirm')
  assert.equal((await view('P01')).owed, '6.00')
  await act('P01', 'claim')
  await drain()
  assert.equal((await view('P01')).received, '6.00')
  await act('V', 'cancel')
  assert.equal((await view('P01')).owed, '0.00')
  assert.equal((await view('P11')).owed, '6.00')
  const cancelled = (await service(db, p, 'V', id)).report
  assert(cancelled)
  assert.equal(totals(cancelled.bookings).due, 6_000_000_000n)
})

test('nine players cannot fund the reduced price, all holds release with no collection', async () => {
  const { open, w } = await fixture('REDUCE-002')
  const { act, drain, view } = await open()
  for (const actor of players.slice(0, 9)) await act(actor, 'join', '6.00')
  await drain()
  assert.equal((await view('P01')).price, null)
  await act('P01', 'close')
  await drain()
  assert.equal((await view('P01')).released, '6.00')
  assert.equal((await view('P01')).state, 'unfilled')
  assert.equal(w.paid.size, 0)
})

test('only V can lower the unsold offer, and publishing before activation freezes the full price', async () => {
  const { offer, publish, p, reduction, reduce } = await fixture('REDUCE-003')
  await assert.rejects(() => reduceOffer(db, p, 'P01', reduction), Problem)
  for (const patch of [{ floor: '61.00' }, { effectiveAt: 'now' }, { effectiveAt: p.slot.deadline }, { extra: 1 }])
    await assert.rejects(() => reduceOffer(db, p, 'V', { ...reduction, ...patch }), Problem)
  await assert.rejects(() => reduceOffer(db, { ...p, practiceDigest: 'practice' }, 'V', reduction), Problem)
  await assert.rejects(() => reduceOffer(db, { ...p, standing: { actor: 'P03', origin: '' } }, 'V', reduction), Problem)
  const at = new Date(Date.now() + 120_000).toISOString()
  const scheduled = await reduce(at)
  assert.equal(scheduled.reduceAt, at)
  assert.equal(scheduled.slot?.total, '72.00')
  assert.equal((await publish(offer)).game?.total, '72.00')
  await assert.rejects(reduce, Problem)
  assert.equal((await load(db, p))[0].slot.reduction, undefined)
  assert.equal((await lookupOffer(db, p))?.slot.total, '72.00')
})

test('publication and discount race preserves one approved price and rejects incompatible profiles', async () => {
  const { p, publish, offer, reduce } = await fixture('REDUCE-004')
  const results = await Promise.allSettled([publish(offer), reduce()])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const { open, p: other } = await fixture('REDUCE-005')
  const { id, slot } = await open()
  const [g] = await load(db, other, id)
  assert.throws(() => reserve(g, { ...other, operatorDesk: false }, Date.now()))
  assert.throws(() => reserve(g, { ...other, key: p.key }, Date.now()))
  assert.throws(() => createGame({ ...other, slot: { ...slot, reduction: undefined } }, 'P01'), Problem)
  g.slot.total = '72.00'
  assert.throws(() => reserve(g, other, Date.now()))
})

test('signer requires a scoped reduction, exact invoice amount and independent price approval', async () => {
  const { open } = await fixture('REDUCE-006')
  const { id, slot } = await open()
  const origin = 'https://wallet.invalid'
  const token = digest('fixture')
  const request: WalletRequest = {
    actor: 'P10', game: id, slot, limit: '6.00', amount: '6.00', hash: `0x${'a'.repeat(64)}`,
    invoice: 'fibt6000000001fixture', payee: 'V', late: false, until: Date.now() + 60_000,
  }
  const verify = (patch: Partial<WalletRequest>) =>
    unpack(origin, token, walletLink(origin, token, { ...request, ...patch }).split('#')[1], 'V')
  assert.equal(verify({}).transfer.amount, 600_000_000n)
  assert.equal(verify({ late: true }).cap, 600_000_000n)
  for (const patch of [{ amount: '7.20' }, { limit: '9.00' }, { invoice: 'fibt7200000001fixture' },
    { slot: { ...slot, reduction: undefined } }, { slot: { ...slot, total: '72.00' } }])
    assert.throws(() => verify(patch))
})

test('the calendar is checked before approval and a changed approval seal blocks publication', async () => {
  const { open } = await fixture('REDUCE-007')
  const { slot } = await open()
  const second = await fixture('REDUCE-008')
  const replacement = await service(db, second.p, 'V', null, {
    ...second.input, resource: 'REDUCE-007', startsAt: new Date(Date.parse(slot.startsAt) + 300_000).toISOString(),
  })
  const { offer } = replacement
  assert(offer)
  await assert.rejects(() => reduceOffer(db, second.p, 'V', { ...second.reduction, offer }), Problem)
  const { reduce, p } = await fixture('REDUCE-009')
  await reduce()
  await db`UPDATE q_venue_reductions SET effective_at=effective_at-interval '1 minute' WHERE pool=${p.pool}`
  await assert.rejects(() => lookupOffer(db, p), Problem)
})
