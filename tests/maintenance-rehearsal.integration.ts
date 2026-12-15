import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rehearse } from '../apps/web/server/maintenance/rehearsal.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { fleet } from './maintenance-fixture.ts'
import { db, reconnect } from './temporary-db.ts'

test('signed rehearsal restarts on original seventh hash, honours early stop and audits all 27 fixtures', async () => {
  const { ctx, manifest, certify, p, w } = await fleet(db)
  const options = {
    mode:'apply' as const,
    pause:async () => {
      const [row] = await db`SELECT game FROM q_demo_runs WHERE pool=${p.pool} AND state='active'`
      await db`UPDATE q_workers SET heartbeat=clock_timestamp() WHERE pool=${p.pool}`
      if (row) for(let i=0;i<120;i++) if (!await tick(db,p,ctx.port,row.game)) break
    },
  }
  const calls = w.calls.size
  await assert.rejects(rehearse(ctx,options),/REHEARSAL_GRANT_REQUIRED/)
  ctx.grant = certify({...manifest,scenarios:['A','A0','B'],rehearsal:'F26-F30-v1',dailyCount:26,dailyPrincipal:'187200000000'})
  const plan = await rehearse(ctx,{mode:'plan'})
  assert.equal(plan.completed,0)
  assert.equal(w.calls.size,calls)
  const initial = await rehearse(ctx,options)
  assert.equal(initial.status,'restart-required')
  const paid = await db`SELECT * FROM q_demo_credits WHERE status='verified'`
  assert.equal(paid.length,6)
  await reconnect()
  ctx.db = db
  const first = await rehearse(ctx,{...options,until:1})
  assert.equal(first.verified,10)
  const partial = await rehearse(ctx,{...options,until:2})
  assert.equal(partial.verified,20)
  const evidence = await rehearse(ctx,options)
  assert.equal(evidence.status,'completed')
  assert.equal(evidence.principal,'187200000000')
  assert.equal(evidence.verified,260)
  assert.equal(evidence.health.reason,'DAILY_LIMIT')
  const before = w.calls.size
  const observed = new Set<string>()
  const audit = await rehearse({...ctx,port:{...ctx.port, async observe(t) {
    assert.equal(t.from, 'V')
    observed.add(t.hash)
    return ctx.port.observe(t)
  }}},{mode:'audit'})
  assert.equal(observed.size,260)
  await assert.rejects(rehearse({...ctx,port:{...ctx.port, async observe(t) {
    return {...await ctx.port.observe(t), receiver:'Missing'}
  }}},{mode:'audit'}),/RESET_WALLET_MISMATCH/)
  assert.equal(audit.verified,260)
  assert.equal(w.calls.size,before)
  await db`UPDATE q_journal SET actor='altered' WHERE revision=1`
  await assert.rejects(rehearse(ctx,{mode:'audit'}),/RECEIPT_CHANGED/)
})
