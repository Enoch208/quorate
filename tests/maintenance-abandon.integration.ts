import assert from 'node:assert/strict'
import { test } from 'node:test'
import { abandon } from '../apps/web/server/maintenance/abandon-run.ts'
import { start } from '../apps/web/server/maintenance/pool.ts'
import { service } from '../apps/web/server/payments/service.ts'
import { load, tick } from '../apps/web/server/payments/store.ts'
import { fleet } from './maintenance-fixture.ts'
import { db, reconnect } from './temporary-db.ts'

async function setup() {
  const pool = await fleet(db)
  const {ctx,p,certify,manifest} = pool
  const grant = certify({...manifest,scenarios:['A'],abandon:'F28-v1',dailyCount:1,dailyPrincipal:'7200000000'})
  ctx.grant = grant
  const heartbeat = async () => db`UPDATE q_workers SET heartbeat=clock_timestamp() WHERE pool=${p.pool}`
  async function work() {
    await heartbeat()
    const [r] = await db`SELECT game FROM q_demo_runs WHERE pool=${p.pool} AND state='active'`
    if (r) for (let i=0;i<150;i++) if (!await tick(db,p,ctx.port,r.game)) break
  }
  return { ...pool, grant, work }
}

test('48h at the read-only entry creates no holds. Two browser exits preserve originals before and after commitment', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.now()+5000})
  const {ctx,p,w,work} = await setup()
  const operations = w.calls.size
  const invoices: string[] = []
  const invoice = ctx.port.invoice
  ctx.port.invoice = async t => {invoices.push(t.hash);return invoice(t)}
  for (let hour=0;hour<=48;hour++) {
    if (hour) t.mock.timers.tick(3600000)
    const view = await service(db,p,null,null)
    assert.equal(view.canCreate,false)
    assert.equal(view.game,null)
    assert.equal((await service(db,p,'P01',null)).games.length,0)
    await work()
    assert.equal((await abandon(ctx,{mode:'plan'})).status,'planned')
  }
  assert.equal(invoices.length,0)
  assert.equal(w.calls.size,operations)
  assert.equal((await load(db,p)).length,0)
  assert.equal((await db`SELECT * FROM q_demo_runs WHERE pool=${p.pool}`).length,0)
  const emitted: string[] = []
  const apply = {
    mode:'apply' as const,
    print:(event: unknown) => emitted.push((event as {status:string}).status),
    pause:async (ms:number) => {t.mock.timers.tick(ms);await work()},
  }
  const pending = await abandon(ctx,{...apply,stopped:()=>emitted.includes('abandoned-pending')})
  assert.equal(pending.phase,'pending')
  assert.equal(w.holds.size,3)
  const [open] = await load(db,p)
  assert.equal(Date.parse(open.slot.deadline)-Date.parse(open.inventory?.grantedAt ?? ''),150000)
  t.mock.timers.tick(Date.parse(open.slot.deadline)-Date.now()-1)
  await work()
  assert.equal(w.holds.size,3)
  t.mock.timers.tick(2)
  await work()
  assert.equal(w.holds.size,0)
  assert.equal((await load(db,p))[0].engine.state,'cancelled')
  assert.equal((await db`SELECT * FROM q_payments WHERE game=${open.id}`).length,0)
  const committed = await abandon(ctx,{...apply,stopped:()=>emitted.includes('close')})
  assert.equal(committed.phase,'committed')
  assert.equal(w.holds.size,24)
  const [sealed] = await load(db,p)
  assert.equal(sealed.engine.state,'settling')
  const hashes = sealed.attempts.map(a=>a.hash)
  await reconnect()
  ctx.db = db
  await work()
  assert.equal(w.holds.size,0)
  assert.equal((await load(db,p,sealed.id))[0].engine.state,'funded')
  const result = await abandon(ctx,apply)
  assert.equal(result.status,'completed')
  assert.equal(result.distinct,37)
  assert.equal(result.pending?.released,3)
  assert.equal(result.pending?.principal,'0')
  assert.equal(result.committed?.principal,'7200000000')
  assert.equal(result.committed?.credits,10)
  assert.equal(result.committed?.released,14)
  assert.deepEqual(result.budget,{remaining:'0',runsLeft:0})
  assert(Date.parse(sealed.slot.startsAt) <= Date.now())
  const [final] = await load(db,p,sealed.id)
  assert.equal(final.engine.state,'booked')
  assert(final.engine.expired)
  assert.deepEqual(final.attempts.map(a=>a.hash),hashes)
  assert.equal(w.calls.size-operations,37)
  assert.equal(invoices.length,37)
  assert.deepEqual(await abandon(ctx,{mode:'audit'}),result)
  assert.deepEqual(await abandon(ctx,apply),result)
  assert.equal(w.calls.size-operations,37)
  assert.equal(invoices.length,37)
  const lost = {...ctx.port,async observe(){return {status:'unknown' as const, sender:'Missing',receiver:'Unknown',fee:0n}}}
  await assert.rejects(abandon({...ctx,port:lost},{mode:'audit'}),/WALLET_PROOF_CHANGED/)
  await db`UPDATE q_journal SET actor='changed' WHERE game=${sealed.id} AND command='confirm'`
  await assert.rejects(abandon(ctx,{mode:'audit'}),/UNEXPECTED_JOURNAL/)
})

test('F28 requires a signed isolated team grant, healthy worker and free budget across earlier grants', async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.now()+5000})
  const {ctx,w,certify,manifest,grant,book,finish,retire} = await setup()
  const options = {mode:'apply' as const}
  const before = w.calls.size
  const spare=certify({...grant.manifest,spare:'F30-hold-v1'})
  await assert.rejects(abandon({...ctx,grant:spare},options),/SPARE_CHECK_REQUIRED/)
  await assert.rejects(start(ctx,'unrelated-request','A'),/INVALID_REQUEST/)
  await assert.rejects(abandon({...ctx,clock:Date.now},options),/INVALID_ABANDONMENT_GRANT/)
  await assert.rejects(abandon({...ctx,grant:certify(manifest)},options),/INVALID_ABANDONMENT_GRANT/)
  await assert.rejects(abandon({...ctx,p:{...ctx.p,walletOrigin:'http://127.0.0.1:9000'}},options),/INVALID_ABANDONMENT_GRANT/)
  await assert.rejects(abandon({...ctx,p:{...ctx.p,database:'nonempty'}},options),/CLOCK_SKEW/)
  await db`UPDATE q_workers SET ready=false WHERE pool=${ctx.p.pool}`
  await assert.rejects(abandon(ctx,options),/PAYMENT_WORKER_STALE/)
  await db`UPDATE q_workers SET ready=true WHERE pool=${ctx.p.pool}`
  assert.equal(w.calls.size,before)
  ctx.grant=certify(manifest)
  const r=await book('A',1)
  t.mock.timers.tick(3600000)
  await finish(r.id)
  await retire()
  ctx.grant=certify({...grant.manifest,revision:2})
  await assert.rejects(abandon(ctx,options),/DAILY_LIMIT/)
  assert.equal((await db`SELECT * FROM q_demo_runs WHERE pool=${ctx.p.pool}`).length,1)
})
