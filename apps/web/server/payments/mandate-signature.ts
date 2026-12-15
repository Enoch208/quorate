import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'
import { mandatePayload } from '../../lib/mandate.ts'
import {
  dates, type MandateAgent, type MandateReceipt, validateTerms, type WeeklyCommand, type WeeklyRule,
} from '../../lib/weekly.ts'
import { testnetChain } from '../fiber/rpc.ts'
import { Problem, validId } from './booking.ts'

function key(pin: string) {
  if (typeof pin !== 'string' || !/^[a-zA-Z0-9_-]{122}$/.test(pin)) return null
  try {
    const publicKey = createPublicKey({ key: Buffer.from(pin, 'base64url'), type: 'spki', format: 'der' })
    return publicKey.asymmetricKeyType === 'ec' && publicKey.asymmetricKeyDetails?.namedCurve === 'prime256v1' &&
      publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') === pin ? publicKey : null
  } catch {
    return null
  }
}

export function validApprovalKey(pin: string) {
  return Boolean(key(pin))
}

function registered(agent: MandateAgent) {
  if (!agent.approvalKey || !agent.pool || !agent.wallet || agent.chainHash !== testnetChain ||
    !/^P0[2-9]$/.test(agent.actor) || !URL.canParse(agent.origin)) return null
  const { origin, hostname, protocol } = new URL(agent.origin)
  if (origin !== agent.origin || !(protocol === 'https:' || (protocol === 'http:' && hostname === '127.0.0.1'))) return null
  return key(agent.approvalKey)
}

function token(agent: MandateAgent, version: number, secret: Buffer, issuedAt: string, nonce: string) {
  return createHmac('sha256', secret).update(JSON.stringify([
    'quorate.mandate.challenge.v1', agent.origin, agent.actor, agent.wallet, agent.pool, agent.chainHash,
    agent.approvalKey, version, issuedAt, nonce,
  ])).digest('base64url')
}

export function issueChallenge(agent: MandateAgent, version: number, secret: Buffer, now = Date.now()) {
  if (!registered(agent) || !Number.isSafeInteger(version) || version < 0 || secret.length !== 32)
    throw new Problem('Register the dedicated test wallet and approval key first.')
  const nonce = randomBytes(16).toString('base64url')
  return `${now}.${nonce}.${token(agent, version, secret, String(now), nonce)}`
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const challengeShape = /^\d{13}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/
const fields = new Set([
  'mode', 'first', 'from', 'to', 'limit', 'monthly', 'id', 'venue', 'resource', 'timeZone', 'practice',
  'captain', 'payee', 'version', 'status', 'skipped', 'recordedAt', 'mandate',
])

function validRule(rule: WeeklyRule, operation: WeeklyCommand['operation']) {
  if (Object.keys(rule).some(field => !fields.has(field)) ||
    !['save', 'skip', 'restore', 'pause', 'resume', 'revoke'].includes(operation) ||
    !Number.isSafeInteger(rule.version) || rule.version < 1 || !validId(rule.id) || rule.mode !== 'auto' ||
    !['paused', 'active', 'revoked'].includes(rule.status) ||
    (rule.status === 'revoked') !== (operation === 'revoke') ||
    (operation === 'pause' && rule.status !== 'paused') || (operation === 'resume' && rule.status !== 'active') ||
    ![rule.captain, rule.venue, rule.payee, rule.timeZone, rule.limit, rule.monthly, rule.first, rule.from, rule.to]
      .every(item => typeof item === 'string' && item.length) ||
    typeof rule.practice !== 'boolean' || typeof rule.resource !== 'string' || validateTerms(rule) ||
    !Array.isArray(rule.skipped) || new Set(rule.skipped).size !== rule.skipped.length) return false
  const days = dates(rule.first)
  return rule.skipped.every(day => days.includes(day))
}

function verifiedDigest(agent: MandateAgent, rule: WeeklyRule, proof: Omit<MandateReceipt, 'digest'>) {
  const publicKey = registered(agent)
  if (!publicKey || !validRule(rule, proof.operation) || typeof proof.signature !== 'string' ||
    !/^[A-Za-z0-9_-]{86}$/.test(proof.signature) || typeof proof.challenge !== 'string' ||
    !challengeShape.test(proof.challenge)) return
  const payload = mandatePayload(agent, rule, proof.operation, proof.challenge)
  const bytes = Buffer.from(proof.signature, 'base64url')
  if (bytes.toString('base64url') === proof.signature &&
    verify('sha256', Buffer.from(payload), { key: publicKey, dsaEncoding: 'ieee-p1363' }, bytes)) return digest(payload)
}

export function verifyMandate(agent: MandateAgent, rule: WeeklyRule) {
  const proof = rule.mandate
  return Boolean(proof && Object.keys(proof).length === 4 && typeof proof.digest === 'string' &&
    verifiedDigest(agent, rule, proof) === proof.digest)
}

export function approveMandate(
  agent: MandateAgent, rule: WeeklyRule, input: WeeklyCommand, secret: Buffer, codeDigest: string, now = Date.now(),
): MandateReceipt {
  const approval = input.data.approval
  if (!approval || typeof approval !== 'object' || Object.keys(approval).length !== 3 ||
    typeof approval.code !== 'string' || !approval.code || approval.code.length > 128 ||
    typeof codeDigest !== 'string' || !same(digest(approval.code), codeDigest))
    throw new Problem('Check the access code for your dedicated test wallet.')
  const { challenge, signature } = approval
  if (typeof challenge !== 'string' || !challengeShape.test(challenge) || rule.version !== input.version + 1 || secret.length !== 32)
    throw new Problem('Refresh and review this weekly schedule before signing.')
  const [issued, nonce, tag] = challenge.split('.')
  const age = now - Number(issued)
  if (!Number.isFinite(age) || age < 0 || age >= 120_000 || !same(tag, token(agent, input.version, secret, issued, nonce)))
    throw new Problem('This approval expired or the schedule changed. Refresh and sign again.')
  const proof = { challenge, signature, operation: input.operation }
  const hash = verifiedDigest(agent, rule, proof)
  if (!hash) throw new Problem('The signed weekly terms do not match the registered approval. Review the latest details.')
  return { ...proof, digest: hash }
}
