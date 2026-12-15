import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dates, type WeeklyCommand } from '../apps/web/lib/weekly.ts'
import { createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, publish } from '../apps/web/server/payments/store.ts'
import { changeWeekly } from '../apps/web/server/payments/weekly.ts'
import { access, cookieName, phoneCommand } from '../apps/web/server/phone/access.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile } from './wallet-fixture.ts'

test('weekly changes belong to one player, survive restart and never create payment attempts', async () => {
  const p = profile()
  await db`INSERT INTO q_workers VALUES (${p.pool}, now(), true)`
  const g = createGame(p, 'P01')
  assert.ok(await publish(db, g, p))
  const actor = 'P02'
  const initial = await service(db, p, actor, g.id)
  const terms = initial.weekly?.defaults
  assert.ok(terms)
  const request: WeeklyCommand = {
    action: 'weekly', operation: 'save', version: 0,
    data: { context: g.id, terms: { ...terms, mode: 'ask', limit: '8.00' } },
  }
  await assert.rejects(changeWeekly(db, p, 'V', request), /personal/)
  await assert.rejects(changeWeekly(db, p, actor, { ...request, data: { context: g.id, terms: { ...terms, monthly: '3.00' } } }), /budget/)
  const saved = await service(db, p, actor, null, request)
  assert.equal(saved.weekly?.version, 1)
  assert.equal(saved.weekly?.weeks.length, 6)
  assert.equal(saved.weekly?.weeks[0].matches[0].id, g.id)
  assert.equal(saved.weekly?.ceiling, '8.00')
  await assert.rejects(service(db, p, actor, null, { action: 'join', id: g.id, version: 1, limit: '9.00' }), /up to/)
  assert.equal((await service(db, p, 'P01', g.id)).weekly?.rule, undefined)
  const operation = (action: WeeklyCommand['operation'], version: number, date?: string) =>
    changeWeekly(db, p, actor, { action: 'weekly', version, operation: action, data: date ? { context: null, date } : { context: null } })
  const concurrent = await Promise.allSettled([operation('skip', 1, terms.first), operation('skip', 1, terms.first)])
  assert.equal(concurrent.filter(r => r.status === 'fulfilled').length, 1)
  await reconnect()
  assert.match((await service(db, p, actor, g.id)).weekly?.block ?? '', /skipped/)
  await assert.rejects(service(db, p, actor, null, { action: 'join', id: g.id, version: 1, limit: '7.20' }), /skipped/)
  await operation('restore', 2, terms.first)
  await operation('pause', 3)
  assert.match((await service(db, p, actor, g.id)).weekly?.block ?? '', /paused/)
  await changeWeekly(db, p, actor, { ...request, version: 4, data: { context: null, terms } })
  assert.equal((await service(db, p, actor, null)).weekly?.rule?.status, 'paused')
  await operation('resume', 5)
  await operation('revoke', 6)
  await assert.rejects(operation('resume', 7))
  const view = await service(db, p, actor, null)
  assert.equal(view.weekly?.rule?.status, 'revoked')
  assert.equal(view.weekly?.weeks.length, 0)
  assert.equal((await load(db, p))[0].attempts.length, 0)
})

test('racing joins cannot overspend the same gross monthly cap', async () => {
  const p = profile()
  await db`INSERT INTO q_workers VALUES (${p.pool}, now(), true)`
  const nextMonth = new Date()
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 5)
  const first = nextMonth.toISOString().slice(0, 10)
  const games = []
  for (const date of dates(first).slice(0, 2)) {
    const copy = { ...p, slot: { ...p.slot, startsAt: `${date}T18:00:00Z`, venue: p.pool } }
    const game = createGame(copy, 'P01')
    assert.ok(await publish(db, game, copy))
    games.push(game)
  }
  await changeWeekly(db, p, 'P03', {
    action: 'weekly', operation: 'save', version: 0,
    data: { context: games[0].id, terms: { mode: 'ask', first, from: '17:00', to: '20:00', limit: '8.00', monthly: '8.00' } },
  })
  const joins = await Promise.allSettled(games.map(game =>
    service(db, p, 'P03', null, { action: 'join', id: game.id, version: 1, limit: '8.00', weeklyVersion: 1 })))
  assert.equal(joins.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(joins.filter(result => result.status === 'rejected' && /monthly budget/.test(result.reason.message)).length, 1)
  const result = await service(db, p, 'P03', null)
  assert.equal(result.weekly?.months[0].remaining, '0.00')
  assert.equal(result.weekly?.months[0].reserved, '8.00')
})

test('P10 can manage one personal plan through its original invitation without discovering other games', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2099-03-07T15:00:00Z') })
  const p = profile()
  p.phoneOrigin = 'https://phone.invalid:8443'
  p.walletOrigin = 'https://phone.invalid:8444'
  await db`INSERT INTO q_workers VALUES (${p.pool}, now(), true)`
  const make = async (date: string) => {
    p.slot = { ...p.slot, venue: p.pool, startsAt: `${date}T17:00:00Z`, deadline: `${date}T16:00:00Z` }
    const { game } = await service(db, p, 'P01', null, { action: 'create' })
    assert(game)
    return game.id
  }
  const original = await make('2099-03-07')
  const next = await make('2099-03-14')
  const open = async (id: string) => {
    const { setCookie, view } = await access(db, [p], id, '', { action: 'login', code: 'code-P10' })
    assert(setCookie && view.weekly?.defaults)
    const token = setCookie.slice(cookieName.length + 1).split(';')[0]
    return { token, view, terms: view.weekly.defaults }
  }
  const { token, terms } = await open(original)
  const draft: WeeklyCommand = {
    action: 'weekly', version: 0, operation: 'save',
    data: { context: original, terms: { ...terms, mode: 'ask', limit: '8.00', monthly: '8.00' } },
  }
  assert.deepEqual(phoneCommand(draft, original), draft)
  for (const data of [
    { ...draft.data, context: next }, { ...draft.data, context: null }, { ...draft.data, actor: 'P01' },
    { ...draft.data, terms: { ...terms, mode: 'auto' } },
    { ...draft.data, terms: { ...terms, payee: 'override' } },
  ]) assert.throws(() => phoneCommand({ ...draft, data }, original), Problem)
  await assert.rejects(access(db, [p], next, token, draft, 'P10'), Problem)
  await assert.rejects(access(db, [p], original, token, draft, 'P01'), Problem)
  await assert.rejects(service(db, p, 'P10', next, draft), Problem)
  const update = async (command: WeeklyCommand) => (await access(db, [p], original, token, command, 'P10')).view
  const saved = await update(draft)
  assert(!JSON.stringify(saved).includes(next))
  assert.deepEqual(saved.weekly?.weeks.flatMap(w => w.matches.map(m => m.id)), [original])
  assert.equal(saved.weekly?.inviteOnly, true)
  const other = await open(next)
  assert(!JSON.stringify(other.view).includes(original))
  assert.equal(other.view.weekly?.rule, undefined)
  assert.equal(other.view.weekly?.otherInvite, true)
  assert.equal(other.view.game?.weeklyCeiling, '8.00')
  const revoke = { ...draft, operation: 'revoke' as const, version: 1, data: { context: next } }
  await assert.rejects(access(db, [p], next, other.token, revoke, 'P10'), /original invitation/)
  const context = { context: original }
  const paused = await update({ ...draft, operation: 'pause', version: 1, data: context })
  assert.equal(paused.game?.canJoin, false)
  await update({ ...draft, operation: 'resume', version: 2, data: context })
  await update({ ...draft, operation: 'skip', version: 3, data: { ...context, date: '2099-03-14' } })
  assert.match((await open(next)).view.weekly?.block ?? '', /skipped/)
  await update({ ...draft, operation: 'restore', version: 4, data: { ...context, date: '2099-03-14' } })
  await reconnect()
  assert.equal((await load(db, p, original))[0].attempts.length, 0)
  const join = { action: 'join' as const, id: original, version: 1, weeklyVersion: 5, limit: '8.00' }
  await assert.rejects(access(db, [p], original, token, { ...join, weeklyVersion: 1 }, 'P10'), /schedule changed/)
  await access(db, [p], original, token, join, 'P10')
  const game = (await load(db, p, original))[0]
  assert.equal(game.attempts.length, 2)
  assert(game.attempts.every(attempt => attempt.approval?.status === 'pending' && !attempt.sent))
  assert.match((await open(next)).view.weekly?.block ?? '', /monthly budget/)
  const stopped = await update({ ...revoke, data: context, version: 5 })
  assert.equal(stopped.weekly?.rule?.status, 'revoked')
  const unrelated = (await open(next)).view
  assert(!JSON.stringify(unrelated).includes(original))
  assert.equal(unrelated.weekly?.rule, undefined)
})
