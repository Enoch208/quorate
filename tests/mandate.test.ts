import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { test } from 'node:test'
import { mandateDraft, mandatePayload } from '../apps/web/lib/mandate.ts'
import type { MandateAgent, WeeklyCommand, WeeklyRule } from '../apps/web/lib/weekly.ts'
import { testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { approveMandate, issueChallenge, validApprovalKey, verifyMandate } from '../apps/web/server/payments/mandate-signature.ts'

const now = Date.parse('2099-03-01T10:00:00Z')
const code = 'fixture approval'
const digest = createHash('sha256').update(code).digest('hex')
const secret = randomBytes(32)
const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const approvalKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
const agent: MandateAgent = {
  actor: 'P03', origin: 'http://127.0.0.1:5240', pool: 'f'.repeat(64), wallet: `02${'d'.repeat(64)}`,
  chainHash: testnetChain, approvalKey,
}
const source = {
  id: 'd'.repeat(48), captain: 'P01', venue: 'Riverside', timeZone: 'Europe/London', practice: true,
  resource: 'North', payee: `03${'a'.repeat(64)}`,
}
const terms = { mode: 'auto' as const, limit: '8.00', monthly: '24.00', first: '2099-03-07', from: '16:00', to: '20:00' }
const rule: WeeklyRule = {
  ...source, ...terms, status: 'active', version: 1, recordedAt: new Date(now).toISOString(), skipped: [],
}
function approval(result = rule, operation: WeeklyCommand['operation'] = 'save', challenge?: string): WeeklyCommand {
  const version = result.version - 1
  const nonce = challenge ?? issueChallenge(agent, version, secret, now)
  const payload = mandatePayload(agent, result, operation, nonce)
  const signature = sign('sha256', Buffer.from(payload), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  const data = { context: source.id, approval: { challenge: nonce, signature, code } }
  return { action: 'weekly', version, operation, data: operation === 'save' ? { ...data, terms } : data }
}

test('a non-exportable Web Crypto approval verifies using only its P-256 public key and the resulting terms', async () => {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  await assert.rejects(crypto.subtle.exportKey('pkcs8', keys.privateKey))
  const pin = Buffer.from(await crypto.subtle.exportKey('spki', keys.publicKey)).toString('base64url')
  const owner = { ...agent, origin: 'https://approval.invalid:8541', approvalKey: pin }
  assert(validApprovalKey(pin))
  const challenge = issueChallenge(owner, 0, secret, now)
  const payload = mandatePayload(owner, rule, 'save', challenge)
  const values = JSON.parse(payload)
  assert.equal(values.maxCalendarMonthGross, '2400000000')
  assert.equal(values.maxLifetimeGross, '4000000000')
  assert.equal(values.maxPerOccurrenceIncludingFees, '800000000')
  assert.equal(values.maxFeePerOccurrence, '0')
  assert.deepEqual(values.allowedCounts, [10, 9])
  assert.deepEqual(values.occurrences, ['2099-03-07', '2099-03-14', '2099-03-21', '2099-03-28', '2099-04-04', '2099-04-11'])
  const bytes = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, new TextEncoder().encode(payload))
  const signature = Buffer.from(bytes).toString('base64url')
  const command = approval()
  command.data.approval = { signature, code, challenge }
  const mandate = approveMandate(owner, rule, command, secret, digest, now)
  assert.equal(mandate.digest, createHash('sha256').update(payload).digest('hex'))
  assert(!JSON.stringify(mandate).includes(code))
  assert.equal(mandatePayload(owner, { ...rule, mandate }, 'save', challenge), payload)
  assert(verifyMandate(owner, { ...rule, mandate }))
  assert(!verifyMandate(agent, { ...rule, mandate }))
})

test('the approval binds actor, origin, node, chain, series, venue key, scope, amounts, dates and operation', () => {
  const receipt = approveMandate(agent, rule, approval(), secret, digest, now)
  const signed = { ...rule, mandate: receipt }
  assert(verifyMandate(agent, signed))
  for (const changed of [
    { actor: 'P04' }, { wallet: 'other' }, { pool: 'other' }, { chainHash: 'other' },
    { origin: 'https://approval.invalid' }, { approvalKey: undefined },
  ]) assert(!verifyMandate({ ...agent, ...changed }, signed))
  const alternatives: Partial<WeeklyRule>[] = [
    { captain: 'P02' }, { id: 'a'.repeat(48) }, { practice: false }, { resource: 'South' }, { venue: 'East' },
    { payee: agent.wallet }, { first: '2099-03-08' }, { from: '15:00' }, { to: '21:00' }, { timeZone: 'UTC' },
    { skipped: ['2099-03-14'] }, { status: 'paused' }, { limit: '9.00' }, { monthly: '36.00' }, { version: 2 },
    { mode: 'remind' }, { mandate: { ...receipt, operation: 'skip' } }, { mandate: { ...receipt, digest: 'bad' } },
    { mandate: { ...receipt, signature: `${receipt.signature}=` } },
  ]
  for (const changed of alternatives) assert(!verifyMandate(agent, { ...signed, ...changed }))
  assert(!verifyMandate(agent, Object.assign({}, signed, { allowSubstitute: true })))
})

test('fresh codes and one-use, version-bound challenges reject stale, misbound and unregistered approvals', () => {
  const first = approval()
  const proof = first.data.approval
  assert(proof)
  assert.notEqual(issueChallenge(agent, 0, secret, now), proof.challenge)
  assert.throws(() => approveMandate(agent, rule, first, secret, digest, now - 1))
  assert.throws(() => approveMandate(agent, rule, first, secret, digest, now + 120000))
  assert.throws(() => approveMandate(agent, rule, first, randomBytes(32), digest, now))
  assert.throws(() => approveMandate(agent, rule, first, secret, '0'.repeat(64), now))
  const higher = { ...rule, version: 2 }
  assert.throws(() => approveMandate(agent, higher, approval(higher, 'save', proof.challenge), secret, digest, now))
  const invalid = approval()
  invalid.data.approval = Object.assign({}, proof, { other: 'field' })
  assert.throws(() => approveMandate(agent, rule, invalid, secret, digest, now))
  for (const changed of [
    { actor: 'V' }, { actor: 'P10' }, { chainHash: 'other' }, { origin: 'http://public.invalid' },
    { origin: 'https://approval.invalid/help' }, { approvalKey: undefined }, { approvalKey: 'invalid' },
  ]) assert.throws(() => issueChallenge({ ...agent, ...changed }, 0, secret, now))
  const wrongCurve = generateKeyPairSync('ec', { namedCurve: 'secp256k1' })
  assert(!validApprovalKey(wrongCurve.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')))
  assert(!validApprovalKey(`${approvalKey}=`))
})

test('skip, restore, pause, resume, edit and revoke sign each resulting rule independently', () => {
  let previous = rule
  for (const operation of ['skip', 'restore', 'pause', 'resume', 'save', 'revoke'] as const) {
    const changes = { action: 'weekly' as const, operation, version: previous.version,
      data: { context: rule.id, date: '2099-03-14', terms: operation === 'save' ? { ...terms, limit: '7.20' } : undefined } }
    const result = mandateDraft(previous, changes)
    const signed = approval(result, operation)
    signed.data = { ...changes.data, approval: signed.data.approval }
    result.mandate = approveMandate(agent, result, signed, secret, digest, now)
    assert(verifyMandate(agent, result))
    assert(!verifyMandate(agent, { ...previous, mandate: result.mandate }))
    previous = result
  }
  assert.equal(previous.status, 'revoked')
  assert.equal(previous.version, 7)
})
