import assert from 'node:assert/strict'
import { test } from 'node:test'
import { health, reservePool, selectPool, start, sweep } from '../apps/web/server/maintenance/index.ts'
import { createGame } from '../apps/web/server/payments/booking.ts'
import { load } from '../apps/web/server/payments/store.ts'
import { fleet } from './maintenance-fixture.ts'
import { db, reconnect } from './temporary-db.ts'

const hour = 3600000

test('25 staged A cycles then A0 and B preserve actual business receipts and reconcile every controlled channel', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 5000 })
  const { p, ctx, book, retire, finish } = await fleet(db)
  for (let i = 0; i < 27; i++) {
    const kind = i === 25 ? 'A0' : i === 26 ? 'B' : 'A'
    const { id, request, run } = await book(kind, i)
    assert.equal((await start(ctx,request,kind)).game, id)
    t.mock.timers.tick(2*hour)
    await finish(id)
    const [before] = await load(db,p,id)
    const planned = await sweep(ctx)
    assert.equal(planned.amount, kind === 'A0' ? '0' : '7200000000')
    assert.equal((await db`SELECT * FROM q_demo_credits WHERE run=${run}`).length,0)
    await retire()
    const [sealed] = await db`SELECT state,receipt FROM q_demo_runs WHERE run=${run}`
    assert.equal(sealed.state,'retired')
    const record = JSON.parse(sealed.receipt)
    assert.equal(record.released,kind === 'A0' ? '7740000000' : kind === 'B' ? '0' : '1260000000')
    assert.equal(record.returned,kind === 'B' ? '1440000000' : '0')
    assert.equal(record.gross,kind === 'B' ? '8640000000' : kind === 'A0' ? '0' : '7200000000')
    assert.deepEqual((await load(db,p,id))[0],before)
    assert.equal((await health(ctx)).ready,true)
  }
  const [counts] = await db`SELECT count(*)::integer AS total,count(DISTINCT c.hash)::integer AS unique_hashes
    FROM q_demo_credits c JOIN q_demo_runs r ON r.run=c.run WHERE c.status='verified' AND r.pool=${p.pool}`
  assert.equal(counts.total,260)
  assert.equal(counts.unique_hashes,260)
  assert.equal((await db`SELECT c.hash FROM q_demo_credits c JOIN q_payments p ON c.hash=p.hash`).length,0)
})

test('six credits survive a restart and a lost seventh reply is observed by original hash', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 5000 })
  const { ctx, book, retire, finish, w } = await fleet(db)
  const { id, run } = await book('A',1)
  t.mock.timers.tick(hour)
  await finish(id)
  for (let n=0;n<6;n++) assert.equal((await sweep(ctx,true)).status,'verified')
  const before = w.calls.size
  const send = ctx.port.send
  ctx.port.send = async (t, address) => { await send(t,address); throw new Error('Lost reply') }
  assert.equal((await sweep(ctx,true)).status,'RECHECK_ORIGINAL')
  ctx.port.send = send
  await reconnect()
  ctx.db = db
  await retire()
  assert.equal(w.calls.size-before,4)
  assert.equal((await sweep(ctx,true)).status,'idle')
  assert.equal((await sweep(ctx,true)).status,'idle')
  assert.equal((await db`SELECT actor FROM q_demo_credits WHERE run=${run} AND status='verified'`).length,10)
})

test('48 idle hours create no holds, abandoned quotes expire, pending holds release, committed runs stay intact', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now()+10000 })
  const { p, ctx, w, submit, drain } = await fleet(db)
  const before = w.calls.size
  await reservePool(ctx,'unpublished-lease','A',createGame(p,'P01'))
  t.mock.timers.tick(61000)
  assert.equal((await sweep(ctx,true)).status,'expired')
  t.mock.timers.tick(48*hour)
  assert.equal((await health(ctx)).ready,true)
  assert.equal((await sweep(ctx,true)).status,'idle')
  assert.equal(w.calls.size,before)
  assert.equal((await load(db,p)).length,0)
  const { game } = await start(ctx,'abandoned-with-holds','A')
  const first = (await load(db,p,game))[0]
  assert.equal(first.engine.legs.length,0)
  assert.equal(first.attempts.length,0)
  assert.equal(Date.parse(first.slot.deadline)-Date.now(),600000)
  await assert.rejects(start(ctx,'competing-run-request','A'))
  await submit(game,'V','grant')
  await assert.rejects(submit(game,'P01','join','7.20'),/approved roster/)
  await submit(game,'P08','join','7.20')
  await drain(game)
  assert.equal(w.holds.size,1)
  t.mock.timers.tick(610000)
  assert.equal((await sweep(ctx,true)).status,'cancelling')
  await drain(game)
  assert.equal(w.holds.size,0)
  assert.equal((await load(db,p,game))[0].engine.state,'cancelled')
  assert.equal((await db`SELECT * FROM q_payments WHERE game=${game}`).length,0)
  assert.equal((await sweep(ctx,true)).status,'retired')
  const other = await fleet(db)
  const committed = await other.book('A',3)
  assert.equal((await sweep(other.ctx,true)).status,'active')
  assert.equal((await load(db,other.p,committed.id))[0].engine.state,'booked')
  t.mock.timers.tick(hour)
  await other.finish(committed.id)
  await other.retire()
})

test('an independently approved tenth payment is excluded and the other nine restore exactly 64.80', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now()+10000 })
  const { ctx, book, finish, retire, w } = await fleet(db,true)
  const { id,run } = await book('A',12)
  t.mock.timers.tick(hour)
  await finish(id)
  assert.equal((await sweep(ctx)).amount,'6480000000')
  await retire()
  const credits = await db`SELECT actor FROM q_demo_credits WHERE run=${run}`
  assert.equal(credits.length,9)
  assert(!credits.some(c => c.actor==='P10'))
  assert(![...w.paid.values()].some(t => t.to==='P10'))
  const [sealed] = await db`SELECT receipt FROM q_demo_runs WHERE run=${run}`
  assert.equal(JSON.parse(sealed.receipt).excluded,'720000000')
})

test('an unhealthy fleet queues traffic, verified spare reopens, unresolved claims and daily caps fence reuse', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now()+10000 })
  const first = await fleet(db)
  const second = await fleet(db)
  await db`UPDATE q_workers SET heartbeat=now()-interval '90 seconds' WHERE pool=${second.p.pool}`
  assert.equal((await health(second.ctx)).reason,'PAYMENT_WORKER_STALE')
  await assert.rejects(start(second.ctx,'stale-worker-request','A'),/PAYMENT_WORKER_STALE/)
  await db`UPDATE q_workers SET heartbeat=now() WHERE pool=${second.p.pool}`
  first.exhaust(18000000000n)
  second.w.failures.add('V')
  assert.equal((await health(first.ctx)).ready,false)
  assert.equal((await health(second.ctx)).ready,false)
  assert.deepEqual(await selectPool([first.ctx,second.ctx],'A'),{ status:'queue', pool:null })
  second.w.failures.delete('V')
  assert.equal((await health(second.ctx)).ready,true)
  assert.equal((await selectPool([first.ctx,second.ctx],'A')).pool,second.p.pool)
  const credit = await second.book('C',2,3)
  t.mock.timers.tick(hour)
  await second.finish(credit.id)
  assert.equal((await sweep(second.ctx,true)).status,'active')
  assert.equal((await db`SELECT * FROM q_demo_credits WHERE run=${credit.run}`).length,0)
  assert.equal((await health(second.ctx)).ready,false)
  first.exhaust(0n)
  first.ctx.grant = first.certify({ ...first.manifest,dailyCount:1,dailyPrincipal:'7200000000' })
  const {id} = await first.book('A',5)
  t.mock.timers.tick(hour)
  await first.finish(id)
  await first.retire()
  assert.equal((await health(first.ctx)).reason,'DAILY_LIMIT')
  await assert.rejects(start(first.ctx,'over-budget-request','A'),/DAILY_LIMIT/)
})

test('unauthorised edits, stale grants and changed sealed data cannot create another reset', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now()+10000 })
  const {p,ctx,book,finish,w,manifest,certify} = await fleet(db)
  const {id,run} = await book('A',8)
  t.mock.timers.tick(hour)
  await finish(id)
  const before = w.calls.size
  for (const altered of [
    { ...manifest,validUntil: Date.now() }, { ...manifest,chain:'not-approved' },
    { ...manifest,channels: manifest.channels.map(c => c.actor==='P01' ? {...c,key:p.nodes.P02.key} : c) },
  ]) await assert.rejects(sweep({...ctx,grant:certify(altered)},true))
  assert.equal(w.calls.size,before)
  assert.equal((await sweep(ctx,true)).status,'verified')
  await db`UPDATE q_demo_runs SET source_digest='changed' WHERE run=${run}`
  await assert.rejects(sweep(ctx,true),/SEALED_SOURCE_CHANGED/)
  assert.equal(w.calls.size,before+1)
})
