import { createHash, createPublicKey, ECDH, verify } from 'node:crypto'
import { paidGame } from '@quorate/domain'
import { check, hash, type NodeConfig, quantity, record, testnetChain } from '../fiber/rpc.ts'

export const principal = paidGame.credit
export const maxFee = principal / 1000n
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export type Pins = {
  chain:string
  venue:NodeConfig
  claim:string
  tenant:string
  root:string
  payee:string
  trampoline:string
  receiptKey:string
  channel:string
}
export type Signed = Omit<Pins,'chain'|'venue'> & {
  invoice:string
  hash:string
  signature:string
  amount:string
  status:'pending'|'received'
  before?:string
  after?:string
  version?:string
  commitment?:string
  recovery?:string
}

export function checkPins(p: Pins) {
  check(p.chain === testnetChain && p.venue &&
    /^http:\/\/(127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}\/?$/.test(p.venue.url) && URL.canParse(p.venue.url),'HOSTED_LOOPBACK_ONLY')
  const keys = [p.venue.key,p.payee,p.trampoline,p.receiptKey,p.root]
  for (const key of keys) {
    check(typeof key === 'string' && /^0[23][0-9a-f]{64}$/.test(key),'HOSTED_BAD_KEY')
    ECDH.convertKey(key,'secp256k1','hex','hex','compressed')
  }
  check(new Set(keys).size === keys.length && typeof p.tenant === 'string' && /^[a-f0-9]{64}$/.test(p.tenant) &&
    typeof p.claim === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(p.claim),'HOSTED_PIN_REQUIRED')
  hash(p.channel)
}

const fixed = ['claim','amount','tenant','root','payee','trampoline','channel','hash','invoice','status','receiptKey','signature']
const evidence = ['before','after','version','commitment','recovery']
export function signedMessage(a: Signed) {
  return JSON.stringify(['quorate.hosted.rebate.v1',a.claim,a.amount,a.tenant,a.root,a.payee,a.trampoline,a.channel,
    a.hash,a.invoice,a.status,a.before ?? '',a.after ?? '',a.version ?? '',a.commitment ?? '',a.recovery ?? ''])
}

export function verifyEnvelope(p: Pins, raw: unknown, status: Signed['status']) {
  checkPins(p)
  const value = record(raw)
  const fields = status === 'pending' ? fixed : [...fixed,...evidence]
  check(fields.length === Object.keys(value).length && fields.every(key => typeof value[key] === 'string'),
    'HOSTED_PROOF_FIELDS')
  const a = raw as Signed
  check(a.status === status && a.amount === String(principal) && a.claim === p.claim && a.root === p.root &&
    a.tenant === p.tenant && a.payee === p.payee && a.receiptKey === p.receiptKey &&
    a.channel === p.channel && a.trampoline === p.trampoline,'HOSTED_RECIPIENT_MISMATCH')
  hash(a.hash)
  check(a.invoice.length < 32768 && a.invoice.startsWith(`fibt${principal}1`) && /^[a-z0-9]+$/.test(a.invoice),
    'HOSTED_INVALID_ADDRESS')
  const key = createPublicKey({
    key:Buffer.from(`3036301006072a8648ce3d020106052b8104000a032200${p.receiptKey}`,'hex'),format:'der',type:'spki',
  })
  check(/^[a-f0-9]{128}$/.test(a.signature) && verify('sha256',Buffer.from(signedMessage(a)),
    {key,dsaEncoding:'ieee-p1363'},Buffer.from(a.signature,'hex')),'HOSTED_SIGNATURE')
  if (status === 'received') {
    const {before,after,version,commitment,recovery} = a
    check(before && after && version && recovery && /^(0|[1-9]\d{0,19})$/.test(before) &&
      /^[1-9]\d{0,19}$/.test(after) && /^[1-9]\d{0,19}$/.test(version) &&
      BigInt(after) < 1n << 64n && BigInt(version) < 1n << 64n && BigInt(after) - BigInt(before) === principal &&
      /^[0-9a-f]{64}$/.test(recovery) && !/^0+$/.test(recovery) && !/^0x0+$/.test(hash(commitment)),
    'HOSTED_RECOVERY_PROOF')
  }
  return a
}

export function parseInvoice(a: Signed, raw: unknown) {
  const invoice = record(record(raw).invoice)
  const data = record(invoice.data)
  check(invoice.currency === 'Fibt' && quantity(invoice.amount) === principal && data.payment_hash === a.hash &&
    typeof invoice.signature === 'string' && /^(?:[01][0-9a-f]){104}$/.test(invoice.signature) &&
    Array.isArray(data.attrs),'HOSTED_INVOICE')
  const attrs = new Map<string,unknown>()
  for (const item of data.attrs) {
    const pairs = Object.entries(record(item))
    check(pairs.length === 1 && !attrs.has(pairs[0][0]),'HOSTED_ATTRIBUTE')
    attrs.set(...pairs[0])
  }
  const feature = attrs.get('feature')
  check(attrs.size === 6 && attrs.get('payee_public_key') === a.payee && attrs.get('trampoline_route_hint') === a.trampoline &&
    attrs.get('hash_algorithm') === 'sha256' && quantity(attrs.get('expiry_time')) === 3600n &&
    quantity(attrs.get('final_htlc_minimum_expiry_delta')) === 86400000n &&
    Array.isArray(feature) && feature.length === 1 && feature[0] === 'TRAMPOLINE_ROUTING_OPTIONAL',
  'HOSTED_INVOICE_TERMS')
  const issued = quantity(data.timestamp)
  check(issued > 0n && issued <= BigInt(Date.now()+30000),'HOSTED_INVOICE_CLOCK')
  return Number(issued + 3600000n)
}
