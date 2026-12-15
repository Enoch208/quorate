import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { pitch, unit } from '../packages/domain/booking.ts'
import { health, selectPool, start, stop } from '../apps/web/server/maintenance/index.ts'
import { drill, type Mode } from '../apps/web/server/maintenance/spare-drill.ts'
import { journal, size } from '../apps/web/server/maintenance/spare-gate.ts'
import { fleet } from './maintenance-fixture.ts'
import { db, reconnect } from './temporary-db.ts'

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis:['Date'],now:Date.now()+5000 })
  const primary = await fleet(db)
  primary.ctx.grant = primary.certify({ ...primary.manifest,dailyCount:1,dailyPrincipal:String(pitch) })
  const {id} = await primary.book('A',1)
  t.mock.timers.tick(3600_000)
  await primary.finish(id)
  await primary.retire()
  assert.equal((await health(primary.ctx)).reason,'DAILY_LIMIT')
  await assert.rejects(start(primary.ctx,'primary-over-budget','A'),/DAILY_LIMIT/)
  await stop(db,primary.p.pool)
  t.mock.timers.reset()

  const spare = await fleet(db)
  const { ctx, p, w, manifest, certify } = spare
  spare.exhaust(-12n*unit)
  const channels = manifest.channels.map(c => ({
    ...c, outbound:String(BigInt(c.outbound)+12n*unit),reverse:String(BigInt(c.reverse)-12n*unit),
  }))
  ctx.grant = certify({ ...manifest,channels,spare:'F30-hold-v1',abandon:'F28-v1',scenarios:['A'] })
  const snapshot = ctx.port.snapshot
  ctx.port.snapshot = async (from,to) => {
    const current = await snapshot(from,to)
    for (const lock of w.holds.values()) {
      if (lock.from === from && lock.to === to) {
        current.sender.offered += lock.amount
        current.receiver.received += lock.amount
      }
      if (lock.to === from && lock.from === to) {
        current.sender.received += lock.amount
        current.receiver.offered += lock.amount
      }
    }
    return current
  }
  ctx.port.settle = async () => assert.fail('The spare drill cannot settle a transfer.')
  const output:object[] = []
  const check = (mode: Mode = '--apply') => drill(ctx,primary.p.pool,mode,e => output.push(e))
  return { primary,spare,ctx,p,w,output,check }
}

test('F30 queues a stopped daily cap and reverse shortfall, then verifies both cancellations before reopening',async t => {
  const {primary,p,ctx,w,check,output} = await setup(t)
  const baseline = w.calls.size
  const paid = [...w.paid.keys()]
  const [proof] = await db`SELECT data FROM q_probes WHERE passed AND data LIKE ${`%${p.pool}%`}`
  assert.equal((await check('plan')).status,'queue')
  assert.equal((await health(ctx)).reason,'SPARE_CHECK_REQUIRED')
  assert.equal((await selectPool([primary.ctx,ctx],'A')).pool,null)
  assert.equal(w.calls.size,baseline)
  const result = await check()
  assert.equal(result.status,'ready')
  assert.equal((await selectPool([primary.ctx,ctx],'A')).pool,p.pool)
  assert.equal(result.primary.stopped,true)
  assert.equal(result.primary.principal,String(pitch))
  assert.deepEqual([...w.paid.keys()],paid)
  assert.equal(w.calls.size,baseline+2)
  assert.equal(w.holds.size,0)
  const run = await journal(db,ctx)
  assert(run)
  assert.equal(run.events.length,8)
  const shortage = JSON.parse(run.events[2].evidence)
  assert.equal(shortage.status,'queue')
  assert.equal(shortage.reason,'SPARE_CHECK_REQUIRED')
  assert.equal(shortage.reverseAvailable,'1620000000')
  assert.equal(w.released.has(run.plan.reverse),true)
  assert.equal(w.released.has(run.plan.forward),true)
  assert.match(JSON.stringify(output),/canary-released/)
  assert.equal((await check('audit')).status,'ready')
  assert.equal((await check()).status,'ready')
  assert.equal(w.calls.size,baseline+2)
  const [original] = await db`SELECT data FROM q_probes WHERE passed AND data LIKE ${`%${p.pool}%`}`
  assert.equal(original.data,proof.data)
  await assert.rejects(start(ctx,'ordinary-request','A'),/INVALID_REQUEST/)
  await start({...ctx,abandon:true},'F28-v1-quote','A')
  assert.equal((await health(ctx)).ready,false)
})

test('F30 lost replies recover by the original hash without repeating sends or allowing early admission',async t => {
  const {ctx,w,check} = await setup(t)
  const sent = w.calls.size
  const send = ctx.port.send
  const observe = ctx.port.observe
  ctx.port.send = async (...args) => {
    await send(...args)
    ctx.port.observe = async () => { throw new Error('Disconnected') }
    throw new Error('Dropped send reply')
  }
  await assert.rejects(check(),/Disconnected/)
  assert.equal(w.holds.size,1)
  assert.equal([...w.holds.values()][0].amount,size)
  assert.equal((await health(ctx)).ready,false)
  await assert.rejects(start({...ctx,abandon:true},'F28-v1-quote','A'),/SPARE_CHECK_REQUIRED|BALANCE_MISMATCH/)
  await reconnect()
  ctx.db = db
  ctx.port.send = send
  ctx.port.observe = observe
  const cancel = ctx.port.cancel
  ctx.port.cancel = async t => { await cancel(t); throw new Error('Dropped release reply') }
  await assert.rejects(check(),/Dropped release reply/)
  assert.equal(w.calls.size,sent+1)
  assert.equal(w.holds.size,0)
  ctx.port.cancel = cancel
  assert.equal((await check()).status,'ready')
  assert.equal(w.calls.size,sent+2)
})

test('F30 a stopped grant permits release of an existing lock but no fresh canary',async t => {
  const {ctx,p,w,check} = await setup(t)
  const sent = w.calls.size
  const send = ctx.port.send
  const observe = ctx.port.observe
  ctx.port.send = async (...args) => {
    await send(...args)
    await stop(db,p.pool)
    ctx.port.observe = async () => { throw new Error('Operator stopped') }
  }
  await assert.rejects(check(),/Operator stopped/)
  assert.equal(w.holds.size,1)
  ctx.port.observe = observe
  assert.equal((await check('--release')).status,'queue')
  await assert.rejects(check('--release'),/NOTHING_TO_RELEASE/)
  await assert.rejects(check(),/SPARE_FENCED/)
  assert.equal(w.holds.size,0)
  assert.equal(w.calls.size,sent+1)
  assert.equal((await health(ctx)).ready,false)
})

test('F30 an unavailable send reply can be recovered immediately from the original two wallets',async t => {
  const {ctx,w,check,output} = await setup(t)
  const sent = w.calls.size
  const send = ctx.port.send
  ctx.port.send = async (...args) => {
    await send(...args)
    throw new Error('Dropped reply')
  }
  assert.equal((await check()).status,'ready')
  assert.equal(w.holds.size,0)
  assert.equal(w.calls.size,sent+2)
  assert.match(JSON.stringify(output),/send-unconfirmed/)
})

test('F30 bad wallet evidence, inventory drift and unsigned profile changes cannot reopen the spare',async t => {
  const {ctx,p,w,check,spare} = await setup(t)
  const baseline = w.calls.size
  const observe = ctx.port.observe
  ctx.port.observe = async () => ({ status:'unknown',sender:'Unknown',receiver:'Unknown',fee:0n })
  await assert.rejects(check(),/CANARY_WALLET_MISMATCH/)
  ctx.port.observe = observe
  spare.exhaust(0n)
  await assert.rejects(check(),/BALANCE_MISMATCH/)
  spare.exhaust(-12n*unit)
  const grant = ctx.grant
  ctx.grant = { ...grant,manifest:{ ...grant.manifest,revision:2 } }
  await assert.rejects(check(),/UNSIGNED_MANIFEST/)
  assert.equal(w.calls.size,baseline)
  ctx.grant = grant
  await check()
  await db`UPDATE q_demo_spare_log SET evidence='{}' WHERE pool=${p.pool} AND step=3`
  assert.equal((await health(ctx)).reason,'SPARE_EVIDENCE_CHANGED')
  await assert.rejects(check('audit'),/SPARE_EVIDENCE_CHANGED/)
})
