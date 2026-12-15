import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { totals } from '../apps/web/lib/report.ts'
import type { Command } from '../apps/web/lib/testnet.ts'
import { testnetChain } from '../apps/web/server/fiber/index.ts'
import { createGame, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, identify, login, players, readProfile } from '../apps/web/server/payments/config.ts'
import { certified, probe } from '../apps/web/server/payments/probe.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { reserve } from '../apps/web/server/payments/work.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

function config(resource: string) {
  const p = profile()
  for (const [actor, node] of Object.entries(p.nodes)) node.key = `02${digest(p.pool + actor)}`
  const inventory = { resource, mode: 'operator', practice: false, timeZone: 'UTC',
    endsAt: new Date(Date.parse(p.slot.startsAt) + 3_600_000).toISOString() }
  const value = {
    chain: testnetChain, key: p.key.toString('hex'), codes: p.codes, nodes: p.nodes, inventory,
    database: 'postgres://invalid', slot: p.slot, exactEight: true,
  }
  return (opts: Record<string, unknown> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'quorate-exact-'))
    try {
      const path = join(dir,'fixture.json')
      writeFileSync(path,JSON.stringify({ ...value, ...opts }),{ mode: 0o600 })
      return readProfile(path)
    } finally {
      rmSync(dir,{ recursive: true })
    }
  }
}

async function fixture(resource: string) {
  const p = config(resource)()
  const w = wallets()
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const view = await service(db,p,'P01',null)
  assert(view.slot?.exactEight && view.canCreate && !view.weekly)
  const { game } = await service(db,p,'P01',null,{ action: 'create' })
  assert(game?.exactEight && !game.canJoin && !game.combine && !game.replacement)
  const { id } = game
  async function show(actor: string, command?: Command) {
    const g = (await service(db,p,actor,id,command)).game
    assert(g)
    return g
  }
  const act = async (actor: string, action: Exclude<Extract<Command, { id: string }>['action'], 'grant'>, limit?: string) =>
    show(actor, { id, action, version: (await show(actor)).version, limit })
  await assert.rejects(act('P01','join','9.00'),Problem)
  await show('V',{ action: 'grant', id, version: game.version, attested: true, calendarReference: resource })
  async function drain() {
    for (let i = 0; i < 100; i++) if (!(await tick(db,p,w.port,id))) return
    assert.fail('Payment queue stalled')
  }
  return { p, w, id, show, act, drain }
}

test('eight individual holds collect 72, one booking grants eight passes and no captain advance', async () => {
  const { p, w, id, show, act, drain } = await fixture('F03-exact')
  for (const value of ['7.20','8.00','9','10.00']) await assert.rejects(act('P01','join',value),Problem)
  const version = (await show('P01')).version
  await assert.rejects(show('P01',{action:'combine',operation:'start',game:id,version}),Problem)
  await assert.rejects(show('P02',{action:'join',id,limit:'9.00',weeklyVersion:1,version}),Problem)
  assert.equal(w.calls.size,0)
  const roster = players.slice(1,9)
  for (const actor of roster) await act(actor,'join','9.00')
  await assert.rejects(act('P10','join','9.00'),Problem)
  await drain()
  assert.equal(w.holds.size,8)
  assert.equal(w.paid.size,0)
  assert([...w.holds.values()].every(leg => leg.amount === 900_000_000n && leg.to === 'V' && leg.from !== 'P01'))
  assert.equal((await show('P01')).price,'9.00')
  await act('P01','close')
  await assert.rejects(act('V','confirm'),Problem)
  await drain()
  const funded = await show('V')
  assert.equal(funded.state,'funded')
  assert.equal(funded.totals.paid,'72.00')
  assert.equal(funded.proofs.length,8)
  assert.equal(w.paid.size,8)
  assert.equal(w.released.size,0)
  const started = await act('V', 'confirm')
  assert(started.inventory?.review?.request)
  await show('V', { action: 'confirm', id, version: started.version, calendar: {
    request: started.inventory.review.request, hold: 'F03-exact', booking: 'F03-exact', attested: true,
  } })
  await reconnect()
  const venue = await show('V')
  assert.equal(venue.reference,'F03-exact')
  assert(venue.admission?.role === 'venue' && venue.admission.roster.length === 8)
  const codes = new Set<string>()
  for (const actor of roster) {
    const player = await show(actor)
    assert(player.admission?.role === 'player' && player.admission.pass)
    codes.add(player.admission.pass.code)
    assert.equal(player.paid,'9.00')
    assert.equal(player.proofs.length,1)
    assert(!player.canJoin && !player.replacement && !player.nextPrice)
  }
  assert.equal(codes.size,8)
  assert.equal((await show('P01')).paid,'0.00')
  await assert.rejects(act('V','confirm'),Problem)
  await assert.rejects(act('P02','requestReplacement'),Problem)
  await assert.rejects(act('P01','join','9.00'),Problem)
  const report = (await service(db,p,'V',id)).report
  assert(report)
  assert.equal(totals(report.bookings).net,7_200_000_000n)
  const entries = await db`SELECT roster,amendments FROM q_venue_slots WHERE game=${id}`
  assert.equal(entries.length,1)
  assert.equal(entries[0].roster,8)
  assert.equal(entries[0].amendments,0)
  await act('V','cancel')
  for (const actor of roster) await act(actor,'claim')
  await drain()
  assert.equal((await show('V')).totals.received,'72.00')
  assert.equal((await show('P02')).admission,undefined)
})

test('seven exact holds release without collecting or issuing passes', async () => {
  const { w, show, act, drain, id } = await fixture('F03-short')
  for (const actor of players.slice(0,7)) await act(actor,'join','9.00')
  await drain()
  assert.equal(w.holds.size,7)
  assert.equal((await show('P01')).price,null)
  await act('P01','close')
  await drain()
  const g = await show('P01')
  assert.equal(g.state,'unfilled')
  assert.equal(g.released,'9.00')
  assert.equal(g.inventory?.status,'released')
  assert(!g.admission)
  assert.equal(w.released.size,7)
  assert.equal(w.paid.size,0)
  assert.equal((await db`SELECT hash FROM q_payments WHERE game=${id}`).length,0)
})

test('fixed price is explicit, isolated from the probe and sealed against late changes', async () => {
  const read = config('F03-profile')
  const p = read()
  const regular = read({ exactEight:undefined })
  assert(!regular.slot?.exactEight)
  assert.notEqual(regular.pool,p.pool)
  assert.equal(identify(p,login(regular,'code-P01') ?? ''),null)
  for (const patch of [{ exactEight:false }, { exactEight:'yes' }, { inventory:undefined },
    { slot:{ ...p.slot,exactEight:undefined,total:'60.00' } }, { practiceDigest:digest('shared') },
    { standing:{actor:'P02',origin:'https://invalid'} }, { phoneOrigin:'https://invalid' }, { operatorDesk:true }])
    assert.throws(() => read(patch))
  const { port } = wallets()
  await probe(db,p,port)
  assert(await certified(db,p,port))
  assert.equal((await load(db,p)).length,0)
  const game = createGame(p,'P01')
  assert.throws(() => reserve(game,regular,Date.now()))
  for (const field of ['owner','slot','mode','seal','inventory','total']) {
    const g = structuredClone(game)
    if (field === 'owner') g.owner = 'P02'
    if (field === 'slot') g.slot.venue = 'New name'
    if (field === 'mode') delete g.engine.exactEight
    if (field === 'seal') delete g.priceSeal
    if (field === 'inventory' && g.inventory) g.inventory.resource = 'Other field'
    if (field === 'total') g.slot.total = '60.00'
    assert.throws(() => reserve(g,p,Date.now()),/terms/)
  }
})
