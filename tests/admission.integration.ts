import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AdmissionCommand } from '../apps/web/lib/admission.ts'
import type { Command } from '../apps/web/lib/testnet.ts'
import { Problem } from '../apps/web/server/payments/booking.ts'
import { players } from '../apps/web/server/payments/config.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

async function fixture(resource: string) {
  const p = profile()
  const w = wallets()
  p.inventory = {
    resource, mode: 'operator', practice: true, timeZone: 'Europe/London',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3_600_000).toISOString(),
  }
  p.slot.inventory = p.inventory
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { game } = await service(db, p, 'P01', null, { action: 'create' })
  assert(game)
  const { id } = game
  const view = async (actor: string, input?: Command) => {
    const data = await service(db, p, actor, id, input)
    assert(data.game)
    return data.game
  }
  const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) =>
    view(actor, { id, action, version: (await view(actor)).version, limit })
  const drain = async () => {
    for (let i = 0; i < 250; i++) if (!(await tick(db, p, w.port, id))) return
    throw new Error('Payments did not settle.')
  }
  const pass = async (player: string) => {
    const data = (await view(player)).admission
    assert(data?.role === 'player' && data.pass)
    return data.pass
  }
  const desk = async () => {
    const data = (await view('V')).admission
    assert(data?.role === 'venue')
    return data
  }
  const admit = async (request: AdmissionCommand['request'], actor = 'V') => {
    const data = (await view(actor, { action: 'attendance', game: id, request })).admission
    assert(data?.role === 'venue' && data.result)
    return data.result
  }
  await view('V', { action: 'grant', id, version: game.version, attested: true, calendarReference: resource })
  for (const player of players.slice(0, 8)) await act(player, 'join', '9.00')
  await drain()
  await act('P01', 'close')
  await drain()
  assert.equal((await view('V')).state, 'funded')
  assert.equal((await view('P01')).admission, undefined)
  assert.equal((await view('V')).admission, undefined)
  await act('V', 'confirm')
  return { p, w, id, view, act, drain, pass, desk, admit }
}

test('only verified places receive private passes and concurrent scans preserve a single entry without debits', async () => {
  const { p, id, view, pass, desk, admit } = await fixture('ADMIT-001')
  const before = await load(db, p, id)
  const passes = await Promise.all(players.slice(0, 8).map(pass))
  assert.equal(new Set(passes.map(item => item.code)).size, 8)
  assert.equal((await view('P10')).admission, undefined)
  const roster = await desk()
  assert.equal(roster.roster.length, 8)
  assert.doesNotMatch(JSON.stringify(roster), /code|limit|amount|hash|principal/)
  const code = passes[0].code
  assert.match(code, /^[0-9A-F]{16}$/)
  assert(!JSON.stringify((await view('P02')).admission).includes(code))
  await assert.rejects(() => admit({ method: 'scan', code }, 'P01'), Problem)
  await assert.rejects(() => admit({ method: 'scan', code: '000' }), Problem)
  const scan = { method: 'scan', code } as const
  const entries = await Promise.all([admit(scan), admit(scan)])
  assert.equal(entries.filter(item => item.duplicate).length, 1)
  assert.equal(entries[0].checkedAt, entries[1].checkedAt)
  await reconnect()
  const duplicate = await admit(scan)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.checkedAt, entries[0].checkedAt)
  assert.equal((await desk()).roster.filter(item => item.checkedAt).length, 1)
  assert.deepEqual((await view('P01')).admission, {
    role: 'player', player: 'P01', checkedAt: entries[0].checkedAt, pass: undefined,
  })
  assert.deepEqual(before, await load(db, p, id))
  const rows = await db`SELECT * FROM q_admissions WHERE game=${id}`
  assert.equal(rows.length, 1)
  assert(!JSON.stringify(rows).includes(code))
})

test('expired challenges, a mismatched booking and cancelled passes fail at the venue', async t => {
  const { id, act, view, pass, admit } = await fixture('ADMIT-002')
  const first = await pass('P02')
  const now = Date.parse(first.expiresAt)
  t.mock.method(Date, 'now', () => now)
  await assert.rejects(() => admit({ method: 'scan', code: first.code }), Problem)
  const renewed = await pass('P02')
  assert.notEqual(first.code, renewed.code)
  await db`UPDATE q_venue_slots SET status='cancelled' WHERE game=${id}`
  await assert.rejects(() => admit({ method: 'scan', code: renewed.code }), Problem)
  assert.equal((await view('P02')).admission, undefined)
  await db`UPDATE q_venue_slots SET status='booked' WHERE game=${id}`
  await act('V', 'cancel')
  await assert.rejects(() => admit({ method: 'scan', code: renewed.code }), Problem)
  assert.equal((await view('P02')).admission, undefined)
})

test('the original pass lasts until confirmed replacement and both old scans and manual admissions then fail', async () => {
  const { act, pass, view, desk, admit, drain } = await fixture('ADMIT-003')
  const first = await pass('P01')
  const original = (await desk()).roster.find(row => row.player === 'P01')
  assert(original)
  await act('P01', 'requestReplacement')
  await act('P09', 'waitForSeat')
  await act('P09', 'acceptReplacement', '9.00')
  await drain()
  assert.equal((await view('P09')).admission, undefined)
  await pass('P01')
  await act('V', 'confirm')
  assert.equal((await view('P01')).admission, undefined)
  await assert.rejects(() => admit({ method: 'scan', code: first.code }), Problem)
  await assert.rejects(() => admit({ method: 'manual', seat: original.seat, reason: 'No phone' }), Problem)
  const next = await pass('P09')
  assert.equal((await admit({ method: 'scan', code: next.code })).player, 'P09')
  assert.equal((await desk()).roster.length, 8)
})

test('manual admissions require a reason and provisional records reconcile once against current paid places', async () => {
  const { id, desk, admit, view } = await fixture('ADMIT-004')
  const [first, second] = (await desk()).roster
  const manual = { method: 'manual', seat: first.seat, reason: 'Unreadable pass' } as const
  await assert.rejects(() => admit({ ...manual, reason: JSON.parse('null') }), Problem)
  await assert.rejects(() => admit(manual, 'P02'), Problem)
  await admit(manual)
  const instant = new Date().toISOString()
  const pending = { method: 'provisional', seat: second.seat, reason: 'Network outage', at: instant } as const
  await assert.rejects(() => admit({ ...pending, at: new Date(0).toISOString() }), Problem)
  await assert.rejects(() => admit({ ...pending, at: new Date(Date.now() + 60_000).toISOString() }), Problem)
  assert.deepEqual(await admit(pending), { player: second.player, checkedAt: instant, duplicate: false })
  assert.equal((await admit(pending)).duplicate, true)
  const records = await db`SELECT actor,reason FROM q_admissions WHERE game=${id} ORDER BY player`
  assert.deepEqual(records.map(row => row.reason), ['Unreadable pass', 'Network outage'])
  assert(records.every(row => row.actor === 'V'))
  assert(!JSON.stringify(await view('P01')).includes('Unreadable pass'))
})
