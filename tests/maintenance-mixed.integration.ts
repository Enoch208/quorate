import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { signedBytes, type Manifest } from '../apps/web/server/maintenance/authority.ts'
import {
  bookingBytes, negative, terms,
} from '../apps/web/server/maintenance/mixed-authority.ts'
import { mixed } from '../apps/web/server/maintenance/mixed-run.ts'
import { load } from '../apps/web/server/payments/store.ts'
import { fleet } from './maintenance-fixture.ts'
import { db } from './temporary-db.ts'

test('F29 CLI rejects writes without both enables and explicit confirmation, including on read-only commands',() => {
  const path = fileURLToPath(new URL('../apps/web/server/maintenance/mixed.ts',import.meta.url))
  function refuses(args:string[],code:string,env:Record<string,string>={}) {
    const child = spawnSync(process.execPath,[path,...args],{env:{NODE_ENV:'test',...env},encoding:'utf8'})
    assert.equal(child.status,1)
    assert.equal(child.stdout,'')
    assert.equal(child.stderr.trim(),code)
  }
  refuses(['prepare'],'F29_ARGUMENTS')
  refuses(['advance','--apply'],'MAINTENANCE_DISABLED',{QUORATE_ENABLE_TESTNET:'1'})
  refuses(['recycle','--apply'],'MAINTENANCE_DISABLED',{QUORATE_ENABLE_MAINTENANCE:'1'})
  refuses(['negative','--apply'],'F29_ARGUMENTS')
  refuses(['audit','--apply'],'F29_ARGUMENTS')
})

async function fixture() {
  const f = await fleet(db,true)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const signature = (text:string) => sign(null,Buffer.from(text),privateKey).toString('base64')
  const certify = (manifest:Manifest) => ({manifest,signature:signature(signedBytes(manifest))})
  f.ctx.operator = publicKey.export({type:'spki',format:'pem'}).toString()
  f.ctx.grant = certify(f.manifest)
  const makeTicket = () => {
    const document = terms(f.ctx)
    return {terms:document,signature:signature(bookingBytes(document))}
  }
  return {...f,certify,makeTicket,ticket:makeTicket()}
}

test('F29 signed trials fail before any wallet or worker access, without spending or creating pooled records',async () => {
  const {ctx,manifest:m,certify,p,w} = await fixture()
  const channels = structuredClone(m.channels)
  channels[0].key = p.nodes.P10.key
  const trials = {
    destination:certify({...m,channels}),
    chain:certify({...m,chain:'0x'+'0'.repeat(64)}),
    stale:certify({...m,validFrom:Date.now()-10000,validUntil:Date.now()-2000}),
  }
  const before = w.calls.size
  const result = await negative(ctx,trials)
  assert.deepEqual(result.results.map(r=>r.refusal),['INVALID_CHANNEL','INACTIVE_GRANT','INACTIVE_GRANT'])
  assert(result.results.every(r=>r.databaseOrWalletCalls===0))
  await assert.rejects(negative(ctx,{...trials,chain:{...trials.chain,signature:ctx.grant.signature}}),/TRIAL_NOT_REJECTED/)
  await assert.rejects(negative(ctx,{...trials,stale:ctx.grant}),/NOT_STALE/)
  await assert.rejects(negative(ctx,{...trials,destination:certify({...m,channels,revision:2})}),/MULTIPLE_FIELDS/)
  assert.equal(w.calls.size,before)
  assert.equal((await db`SELECT run FROM q_demo_runs WHERE pool=${p.pool}`).length,0)
})

test('F29 refuses altered booking terms, a different slot and a channel balance mismatch',async () => {
  const {ctx,ticket,p,exhaust,w} = await fixture()
  const before = w.calls.size
  await assert.rejects(mixed(ctx,{...ticket,signature:ctx.grant.signature},'prepare'),/APPROVAL_REQUIRED/)
  await assert.rejects(mixed(ctx,{...ticket,terms:{...ticket.terms,controlledHold:'81.00'}},'prepare'),/APPROVAL_REQUIRED/)
  const old = p.slot.venue
  p.slot.venue='Another pitch'
  await assert.rejects(mixed(ctx,ticket,'prepare'),/APPROVAL_REQUIRED/)
  p.slot.venue=old
  exhaust(18000000000n)
  await assert.rejects(mixed(ctx,ticket,'prepare'),/BALANCE_MISMATCH/)
  assert.equal((await load(db,p)).length,0)
  assert.equal(w.calls.size,before)
})

test('F29 refuses even a one-shannon budget shortfall before creating a game or sending a hold',async () => {
  const {ctx,manifest,certify,makeTicket,p,w} = await fixture()
  const before = w.calls.size
  ctx.grant = certify({...manifest,dailyPrincipal:'6479999999'})
  await assert.rejects(mixed(ctx,makeTicket(),'prepare'),/DAILY_LIMIT/)
  assert.equal((await db`SELECT run FROM q_demo_runs WHERE pool=${p.pool}`).length,0)
  assert.equal((await load(db,p)).length,0)
  assert.equal(w.calls.size,before)
})

test('F29 pauses for the independent player and retains the separate 7.20 after nine verified returns',
  {timeout:30000},async t => {
  t.mock.timers.enable({apis:['Date'],now:Date.now()+5000})
  const {ctx,p,w,ticket,submit,drain,finish} = await fixture()
  const before = w.calls.size
  assert.equal((await mixed(ctx,ticket,'plan')).status,'not-started')
  const opened = await mixed(ctx,ticket,'prepare')
  assert('game' in opened && typeof opened.game === 'string')
  const id = opened.game
  assert.equal(opened.status,'awaiting-independent-player')
  assert.equal(w.calls.size,before)
  assert.equal((await mixed(ctx,ticket,'prepare')).status,'awaiting-independent-player')
  await drain(id)
  assert.equal((await mixed(ctx,ticket,'advance')).status,'awaiting-independent-player')
  assert(![...w.holds.values()].some(t=>t.from==='P10'))
  assert.equal([...w.holds.values()].reduce((sum,t)=>sum+t.amount,0n),7740000000n)
  await submit(id,'P10','join','7.20')
  assert.equal((await mixed(ctx,ticket,'advance')).status,'wallet-pending')
  await drain(id)
  const [confirmed] = await Promise.all([
    mixed(ctx,ticket,'advance'),
    (async () => {
      for (let i=0;i<60;i++) {
        const [g] = await load(db,p,id)
        if (g.engine.state==='settling') return drain(id)
        await wait(30)
      }
      assert.fail('A verified independent payment did not start collection')
    })(),
  ])
  assert.equal(confirmed.status,'admissions-open')
  assert.equal((await mixed(ctx,ticket,'plan')).status,'not-terminal')
  await assert.rejects(mixed(ctx,ticket,'recycle'),/NOT_TERMINAL/)
  t.mock.timers.tick(3*3600000)
  await finish(id)
  const [booked] = await load(db,p,id)
  const calls = w.calls.size
  const changed = {...ctx,port:{...ctx.port,observe:async (t:Parameters<typeof ctx.port.observe>[0]) => {
    const receipt = await ctx.port.observe(t)
    return t.from==='P01' && receipt.status==='released' ? {...receipt,fee:1n} : receipt
  }}}
  await assert.rejects(mixed(changed,ticket,'recycle'),/F29_TEAM_RECEIPT_CHANGED/)
  assert.equal(w.calls.size,calls)
  const planned = await mixed(ctx,ticket,'plan')
  assert('controlled' in planned && 'targets' in planned)
  assert.equal(planned.controlled,'6480000000')
  assert.equal(planned.excluded,'720000000')
  assert.equal(planned.targets,9)
  assert.equal(w.calls.size,calls)
  assert.equal((await db`SELECT actor FROM q_demo_credits WHERE run=${planned.run}`).length,0)
  const result = await mixed(ctx,ticket,'recycle')
  assert('credits' in result && result.credits===9)
  assert.equal(result.status,'retired')
  await assert.rejects(mixed(changed,ticket,'audit'),/F29_TEAM_RECEIPT_CHANGED/)
  assert.equal((await mixed(ctx,ticket,'audit')).status,'retired')
  assert.equal((await mixed(ctx,ticket,'recycle')).status,'retired')
  assert.deepEqual((await load(db,p,id))[0],booked)
  assert(![...w.paid.values()].some(t=>t.to==='P10'))
  assert.equal(w.calls.size,calls+9)
  const [entry] = await db`SELECT principal FROM q_demo_runs WHERE run=${planned.run}`
  assert.equal(entry.principal,'6480000000')
})
