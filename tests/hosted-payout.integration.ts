import assert from 'node:assert/strict'
import { createHash, ECDH, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { test } from 'node:test'
import { hex, testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { maxFee, type Pins, principal, type Signed, signedMessage, verifyEnvelope } from '../apps/web/server/hosted/proof.ts'
import { rebate } from '../apps/web/server/hosted/rebate.ts'
import type { Venue } from '../apps/web/server/hosted/venue.ts'
import { db, reconnect } from './temporary-db.ts'

const bytes = (size=32) => randomBytes(size).toString('hex')
function pair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec',{namedCurve:'secp256k1'})
  const point = publicKey.export({type:'spki',format:'der'}).subarray(-65)
  return { privateKey, key:ECDH.convertKey(point,'secp256k1',undefined,'hex','compressed') as string }
}

function fixture() {
  const recipient = pair()
  const pins: Pins = {
    chain:testnetChain,venue:{url:'http://127.0.0.1:19009',key:pair().key},claim:bytes(8),
    tenant:bytes(),root:pair().key,payee:pair().key,trampoline:pair().key,receiptKey:recipient.key,channel:`0x${bytes()}`,
  }
  const secret = randomBytes(32)
  const hash = `0x${createHash('sha256').update(secret).digest('hex')}`
  const base: Signed = {
    claim:pins.claim,tenant:pins.tenant,root:pins.root,payee:pins.payee,trampoline:pins.trampoline,
    receiptKey:pins.receiptKey,channel:pins.channel,invoice:`fibt1800000001${bytes(80)}`,amount:'180000000',
    hash,status:'pending',signature:'',
  }
  function signed(change:Partial<Signed>) {
    const a = {...base,...change}
    a.signature = sign('sha256',Buffer.from(signedMessage(a)),{
      key:recipient.privateKey,dsaEncoding:'ieee-p1363',
    }).toString('hex')
    return a
  }
  const pending = signed({})
  const receipt = signed({ status:'received',before:'3000000000',after:'3180000000',version:'102',
    commitment:`0x${bytes()}`,recovery:bytes() })
  const attrs: Record<string,unknown>[] = [
    {payee_public_key:pins.payee},{trampoline_route_hint:pins.trampoline},{feature:['TRAMPOLINE_ROUTING_OPTIONAL']},
    {hash_algorithm:'sha256'},{expiry_time:hex(3600n)},{final_htlc_minimum_expiry_delta:hex(86400000n)},
  ]
  const invoice = {currency:'Fibt',amount:hex(principal),signature:'01'.repeat(104),data:{
    timestamp:hex(BigInt(Date.now()-1000)),payment_hash:hash,attrs,
  }}
  const state = {
    sends:0, payment:'Missing', debit:0n, fee:maxFee, payerSecret:`0x${secret.toString('hex')}`,
    locked:false, outpoint:`0x${bytes(36)}`, channelId:`0x${bytes()}`,
  }
  const venue: Venue = {
    key:pins.venue.key, async verify(){ return 1n },
    async rpc(method, fields) {
      if (method === 'parse_invoice') return {invoice}
      if (method === 'list_channels') return {channels:[{
        state:{state_name:'ChannelReady'},enabled:true,is_public:false,is_one_way:false,funding_udt_type_script:null,
        pubkey:pins.trampoline,channel_outpoint:state.outpoint,channel_id:state.channelId,
        local_balance:hex(9000000000n-state.debit),remote_balance:hex(16000000000n+state.debit),
        offered_tlc_balance:'0x0',received_tlc_balance:'0x0',pending_tlcs:state.locked ? [{}] : [],
      }]}
      if (method === 'get_payment') {
        assert.equal(fields?.payment_hash,hash)
        if (state.payment === 'Missing') return null
        return {status:state.payment,fee:hex(state.fee),payment_hash:hash,
          payment_preimage:state.payment === 'Success' ? state.payerSecret : null}
      }
      if (method === 'send_payment') {
        assert.deepEqual(fields,{invoice:base.invoice,target_pubkey:base.payee,amount:'0xaba9500',
          payment_hash:hash,max_fee_amount:'0x2bf20',trampoline_hops:[pins.trampoline],max_parts:'0x1'})
        state.sends++
        throw new Error('lost reply')
      }
      assert.fail('unexpected RPC')
    },
  }
  return {ctx:{pins,pending,venue,db},state,receipt,signed,invoice}
}

test('hosted invoice and signed proof require pinned identities, owner, amount, expiry and trampoline', async () => {
  const {ctx,state,receipt,invoice,signed} = fixture()
  const {pending,pins} = ctx
  for (const change of [{amount:'180000001'},{claim:'other'},{tenant:bytes()},{root:pair().key},
    {receiptKey:pair().key},{payee:pair().key},{trampoline:pair().key},{channel:`0x${bytes()}`}])
    assert.throws(() => verifyEnvelope(pins,signed(change),'pending'))
  assert.throws(() => verifyEnvelope(pins,{...pending,hash:`0x${bytes()}`},'pending'))
  assert.throws(() => verifyEnvelope(pins,signed({...receipt,after:'3180000001'}),'received'))
  await assert.rejects(rebate({...ctx,pins:{...pins,venue:{...pins.venue,url:'https://invalid'}}},'plan'))
  await assert.rejects(rebate({...ctx,pins:{...pins,chain:bytes()}},'plan'))
  const plan = await rebate(ctx,'plan')
  assert.equal(plan.status,'planned')
  await assert.rejects(rebate({...ctx,approval:bytes()},'send'),/APPROVAL_CHANGED/)
  for (const attr of [{feature:['BASIC_MPP_OPTIONAL']},{udt_script:'0x01'},{payment_secret:bytes()}]) {
    invoice.data.attrs.push(attr)
    await assert.rejects(rebate(ctx,'plan'))
    invoice.data.attrs.pop()
  }
  invoice.data.timestamp = hex(BigInt(Date.now()-3600000))
  await assert.rejects(rebate(ctx,'plan'),/EXPIRED/)
  assert.equal(state.sends,0)
})

test('a lost venue reply resumes by the original hash, never doubles and waits for both signed recovery and payer proof', async () => {
  const {ctx,state,receipt,signed} = fixture()
  const plan = await rebate(ctx,'plan')
  assert('approval' in plan)
  const go = {...ctx,approval:plan.approval}
  const sends = await Promise.allSettled([rebate(go,'send'),rebate(go,'send')])
  assert(sends.some(s => s.status === 'fulfilled' && s.value.status === 'checking'))
  assert.equal(state.sends,1)
  await reconnect()
  go.db = db
  assert.equal((await rebate(go,'send')).status,'checking')
  assert.equal(state.sends,1)
  await assert.rejects(rebate({...go,pending:signed({hash:`0x${bytes()}`})},'send'),/ORIGINAL_REQUIRED/)
  state.payment = 'Inflight'
  assert.equal((await rebate({...go,receipt},'check')).status,'checking')
  state.payment = 'Success'
  await assert.rejects(rebate({...go,receipt},'check'),/BALANCE/)
  state.debit = principal+maxFee
  state.locked = true
  await assert.rejects(rebate({...go,receipt},'check'),/LOCKS/)
  state.locked = false
  state.fee = maxFee+1n
  await assert.rejects(rebate({...go,receipt},'check'),/PAYER_PROOF/)
  state.fee = maxFee
  const original = state.payerSecret
  state.payerSecret = `0x${bytes()}`
  await assert.rejects(rebate({...go,receipt},'check'),/PREIMAGE/)
  state.payerSecret = original
  assert.equal((await rebate(go,'check')).status,'awaiting-receipt')
  await assert.rejects(rebate({...go,receipt:{...receipt,version:'103'}},'check'),/SIGNATURE/)
  const other = signed({...receipt,hash:`0x${bytes()}`})
  await assert.rejects(rebate({...go,receipt:other},'check'),/ORIGINAL_REQUIRED/)
  assert.equal((await rebate({...go,receipt},'check')).status,'received')
  assert.equal((await rebate({...go,receipt},'send')).status,'received')
  assert.equal(state.sends,1)
  const evidence = await db`SELECT event,proof FROM q_hosted_events WHERE claim=${go.pins.claim} ORDER BY id`
  assert.deepEqual(evidence.map(row => row.event),['dispatching','awaiting-receipt','received'])
  const saved = JSON.stringify(evidence)
  assert(!saved.includes(original) && !saved.includes(go.pending.invoice))
})
