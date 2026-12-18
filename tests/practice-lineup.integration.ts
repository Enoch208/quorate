import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PracticeLineupCommand } from '../apps/web/lib/practice-lineup.ts'
import { createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, login, players, switchRole } from '../apps/web/server/payments/config.ts'
import { previewLineup } from '../apps/web/server/payments/practice-lineup.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, publish, tick } from '../apps/web/server/payments/store.ts'
import { phoneCommand } from '../apps/web/server/phone/access.ts'
import { practiceReference, practiceStep } from '../scripts/pilot/practice.mjs'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function fixture() {
  const p = profile()
  p.walletOrigin = 'https://wallet.example.invalid'
  p.phoneOrigin = 'https://phone.example.invalid'
  p.practiceDigest = digest('local desk')
  p.inventory = {
    mode: 'operator', practice: true, resource: p.pool, timeZone: 'Europe/London',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3600000).toISOString(),
  }
  p.slot.inventory = p.inventory
  p.codes.P11 = digest('spare')
  p.nodes.P11 = { url: '', key: digest('spare') }
  const desk = login(p, 'local desk', true)
  assert(desk)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const upcoming = await service(db, p, 'P01', null)
  assert(upcoming.offer)
  const published = await service(db, p, 'P01', null, { action: 'publish', offer: upcoming.offer }, desk)
  const first = published.game
  assert(first)
  assert.equal(first.practiceLineup, undefined)
  const { id } = first
  const granted = await service(db, p, 'V', id, {
    action: 'grant', version: first.version, id, attested: true, calendarReference: 'Practice 01',
  })
  assert.equal(granted.game?.practiceLineup, undefined)
  const review = await service(db, p, 'P01', id, undefined, desk)
  const game = review.game
  assert(game?.practiceLineup)
  const request: PracticeLineupCommand = {
    game: id, action: 'practiceLineup', version: game.version, approval: game.practiceLineup.approval, accepted: true,
  }
  const submit = (input = request) => service(db, p, 'P01', null, input, desk)
  const current = async () => (await load(db, p, id))[0]
  return { id, desk, p, game, request, submit, current }
}

test('one confirmed practice review creates 23 holds for the nine team wallets, leaving P10 independent', async () => {
  const { id, p, game, submit, current } = await fixture()
  const offer = game.practiceLineup
  assert(offer)
  assert.equal(offer.maximum, '77.40')
  assert.deepEqual(offer.groups.map(g => [g.limit, g.total]), [['9.00', '63.00'], ['7.20', '14.40']])
  assert.equal((await current()).attempts.length, 0)
  const result = await Promise.allSettled([submit(), submit()])
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1)
  await reconnect()
  await assert.rejects(submit())
  const queued = await current()
  assert.deepEqual(queued.engine.players.map(player => player.id), players.slice(0, 9))
  assert.equal(queued.attempts.length, 23)
  assert.equal(new Set(queued.attempts.map(a => a.hash)).size, 23)
  assert(queued.attempts.every(a => a.stage === 'planned' && !a.approval))
  assert.equal(queued.engine.legs.reduce((sum, leg) => sum + leg.amount, 0n), 7740000000n)
  assert(queued.engine.legs.every(l => l.kind === 'hold' && l.decision === 'hold'))
  const audit = await db`SELECT actor,changes FROM q_journal WHERE game=${id} AND command='practiceLineup'`
  assert.equal(audit.length, 1)
  assert.equal(audit[0].actor, 'P01')
  assert.equal(JSON.parse(audit[0].changes).practiceLineup.maximum, '77.40')
  const w = wallets()
  for (let i = 0; i < 100; i++) if (!await tick(db, p, w.port, id)) break
  assert.equal(w.holds.size, 23)
  assert.equal(w.paid.size, 0)
  const waiting = (await service(db, p, 'P10', id)).game
  assert(waiting)
  assert.equal(waiting.count, 9)
  assert.equal(waiting.price, null)
  await service(db, p, 'P10', id, { action: 'join', id, version: waiting.version, limit: '7.20' })
  const tenth = await current()
  assert.equal(tenth.attempts.length, 24)
  assert.equal(tenth.attempts.at(-1)?.approval?.status, 'pending')
  assert.equal(tenth.engine.legs.at(-1)?.player, 'P10')
  assert(!tenth.engine.players.some(player => player.id === 'P11'))
})

test('private practice waits for a phone signature, stops at booking and leaves the phone refund to P10', async t => {
  const { p, id, desk, current } = await fixture()
  const w = wallets()
  const port = { ...w.port, offer: async () => 'test-offer' }
  const ref = practiceReference(await current())
  const step = (action: string) => practiceStep(db, p, id, desk, action, ref)
  await assert.rejects(step('team'))
  p.device = true
  p.nodes.P10.url = 'http://localhost:18981/'
  p.nodes.P10.token = 'test-gateway'
  await assert.rejects(practiceStep(db, p, id, desk, 'team', 'wrong'))
  await assert.rejects(practiceStep(db, { ...p, operatorDesk: true }, id, desk, 'team', ref))
  await assert.rejects(practiceStep(db, p, id, login(p, 'code-P01', true), 'team', ref))
  assert.equal((await current()).attempts.length, 0)
  assert.equal((await step('team')).done, false)
  assert.equal((await step('team')).done, false)
  assert.equal((await current()).attempts.length, 23)
  const drain = async () => {
    for (let i = 0; i < 100; i++) if (!await tick(db, p, port, id)) break
  }
  await drain()
  assert.equal((await step('team')).done, true)
  assert.equal((await step('book')).done, false)
  await assert.rejects(step('refund'))
  assert.equal((await current()).engine.state, 'open')
  await service(db, p, 'P10', id, { action: 'join', id, version: (await current()).version, limit: '7.20' })
  assert.equal((await step('book')).done, false)
  await tick(db, p, port, id)
  const phone = (await current()).attempts.at(-1)
  assert(phone?.approval?.status === 'pending' && phone.stage === 'prepared')
  assert.equal(w.calls.size, 23)
  assert.equal((await step('book')).done, false)
  assert.equal((await current()).engine.state, 'open')
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.pathname, `/decision/${phone.hash}`)
    return Response.json({ status: 'approved' })
  })
  w.holds.set(phone.hash, { hash: phone.hash, from: 'P10', to: 'V', amount: 720000000n })
  await drain()
  assert.equal((await step('book')).done, false)
  await drain()
  assert.equal((await step('book')).done, true)
  assert.equal((await step('book')).done, true)
  assert.equal((await current()).engine.state, 'booked')
  assert.equal(w.paid.size, 10)
  assert.equal(w.released.size, 14)
  assert.equal((await step('refund')).done, false)
  for (let n = 0; n < 9; n++) {
    assert.equal((await step('refund')).done, false)
    await drain()
  }
  assert.equal((await step('refund')).done, true)
  const receipt = (await service(db, p, 'P10', id)).game
  assert.equal(receipt?.owed, '7.20')
  assert.equal(receipt?.received, '0.00')
  assert.equal(receipt?.canClaim, true)
  assert.equal(w.paid.size, 19)
  assert(!Array.from(w.paid.values()).some(t => t.to === 'P10'))
  assert(!w.calls.has(phone.hash))
})

test('only the signed local captain desk can approve a current review for this empty practice game', async () => {
  const { id, p, desk, submit, request, current } = await fixture()
  const regular = login(p, 'code-P01', true)
  const alternate = switchRole(p, desk, 'P02', true)
  assert(regular && alternate)
  for (const [actor, session] of [['P01', ''], ['P01', regular], ['P01', alternate], ['P02', desk], ['V', desk], ['P10', desk]]) {
    const view = await service(db, p, actor, id, undefined, session)
    assert.equal(view.game?.practiceLineup, undefined)
    await assert.rejects(service(db, p, actor, id, request, session), Problem)
  }
  assert.throws(() => phoneCommand(request, id), Problem)
  await assert.rejects(service(db, { ...p, operatorDesk: true }, 'P01', id, request, desk), Problem)
  await assert.rejects(service(db, { ...p, practiceDigest: undefined }, 'P01', id, request, desk), Problem)
  await assert.rejects(service(db, p, 'P01', 'a'.repeat(48), request, desk), Problem)
  await assert.rejects(submit({ ...request, version: 5 }), Problem)
  await assert.rejects(submit({ ...request, approval: 'invalid' }), Problem)
  await assert.rejects(submit(Object.assign({ ...request }, { accepted: false })), Problem)
  await assert.rejects(submit(Object.assign({ ...request }, { players: ['P10'] })), Problem)
  const past = await previewLineup(db, p, await current(), 'P01', desk, true, Date.now() - 305000)
  assert(past)
  await assert.rejects(submit({ ...request, approval: past.approval }), Problem)
  const edited = { ...p, nodes: { ...p.nodes, P09: { ...p.nodes.P09, key: digest('wrong') } } }
  await assert.rejects(service(db, edited, 'P01', id, request, desk), Problem)
  await db`UPDATE q_workers SET ready=false WHERE pool=${p.pool}`
  await assert.rejects(submit(), Problem)
  assert.equal((await current()).attempts.length, 0)
})

test('any weekly change invalidates the nine-wallet consent and current caps still apply after a fresh review', async () => {
  const { id, p, submit, current, request, desk } = await fixture()
  const review = async () => {
    const preview = (await service(db, p, 'P01', id, undefined, desk)).game?.practiceLineup
    assert(preview)
    return { ...request, approval: preview.approval }
  }
  const terms = (await service(db, p, 'P07', id)).weekly?.defaults
  assert(terms)
  await service(db, p, 'P07', id, {
    action: 'weekly', operation: 'save', version: 0, data: { context: id, terms: { ...terms, limit: '7.20' } },
  })
  await assert.rejects(submit(), /Review the empty/)
  const limited = await review()
  await assert.rejects(submit(limited), /weekly schedule/)
  await service(db, p, 'P07', id, { action: 'weekly', operation: 'revoke', version: 1, data: { context: id } })
  await assert.rejects(submit(limited), /Review the empty/)
  await assert.rejects(submit(), /Review the empty/)
  assert.equal((await current()).engine.players.length, 0)
  assert.equal((await current()).attempts.length, 0)
  await submit(await review())
  assert.equal((await current()).attempts.length, 23)
})

test('a conflicting game or a player joining after review prevents all nine practice holds', async () => {
  const { id, p, request, submit, current } = await fixture()
  const other = { ...p, inventory: undefined, slot: { ...(await current()).slot, inventory: undefined, venue: p.pool } }
  const occupied = createGame(other, 'P01')
  await publish(db, occupied, other)
  await service(db, p, 'P09', occupied.id, { action: 'join', id: occupied.id, version: 1, limit: '8.00' })
  await assert.rejects(submit(), /already has a game/)
  assert.equal((await current()).attempts.length, 0)
  await service(db, p, 'P02', id, { action: 'join', id, version: request.version, limit: '7.20' })
  await assert.rejects(submit(), Problem)
  assert.equal((await current()).attempts.length, 1)
})
