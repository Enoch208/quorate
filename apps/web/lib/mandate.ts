import { football, pitch } from '@quorate/domain'
import { dates, maximum, money, type MandateAgent, type WeeklyCommand, type WeeklyRule } from './weekly.ts'

export function mandatePayload(
  agent: MandateAgent, rule: WeeklyRule, operation: WeeklyCommand['operation'], challenge: string,
) {
  if (!agent.approvalKey) throw new Error('Register an approval key before signing.')
  const allowed = football.filter(rate => rate.share <= money(rule.limit))
  const occurrences = dates(rule.first)
  return JSON.stringify({
    schema: 'quorate.mandate.v1', origin: agent.origin, chainHash: agent.chainHash, asset: 'native-ckb',
    pool: agent.pool, owner: agent.actor, wallet: agent.wallet, approvalKey: agent.approvalKey,
    seriesId: rule.id, captain: rule.captain, sport: 'football', venue: rule.venue,
    resource: rule.resource, practice: rule.practice, payee: rule.payee, total: String(pitch),
    operation, version: rule.version, mode: rule.mode, status: rule.status, challenge,
    timeZone: rule.timeZone, first: rule.first, occurrences, skipped: [...rule.skipped].sort(),
    localWindow: [rule.from, rule.to], maxOccurrences: occurrences.length, maxGamesPerOccurrence: 1,
    maxPerOccurrenceIncludingFees: String(money(rule.limit)), maxCalendarMonthGross: String(money(rule.monthly)),
    maxLifetimeGross: String(money(maximum(rule, rule.skipped))), maxFeePerOccurrence: '0',
    allowedCounts: allowed.map(rate => rate.size), shares: allowed.map(rate => String(rate.share)),
    allowGroupMerge: false, allowLateEntry: false, allowSubstitute: false,
  })
}

export function mandateDraft(
  previous: WeeklyRule, command: WeeklyCommand,
): WeeklyRule {
  const { operation, data, version } = command
  const status = operation === 'revoke' ? 'revoked' : operation === 'pause' ? 'paused' :
    operation === 'resume' ? 'active' : previous.status
  const skipped = operation === 'skip' && data.date ? [...previous.skipped, data.date] :
    operation === 'restore' ? previous.skipped.filter(date => date !== data.date) : previous.skipped
  return { ...previous, ...data.terms, status, skipped, version: version + 1, mandate: undefined }
}

function base64url(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function storageId(agent: MandateAgent) {
  if (!globalThis.isSecureContext || globalThis.location.origin !== agent.origin)
    throw new Error('Open your registered Quorate address in the browser that holds your approval key.')
  return JSON.stringify([agent.actor, agent.wallet, agent.chainHash])
}

function openVault(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('quorate-weekly-approvals', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('keys')
    request.onerror = () => reject(new Error('This browser can’t open your approval key storage.'))
    request.onblocked = () => reject(new Error('Close other Quorate tabs and try again.'))
    request.onsuccess = () => resolve(request.result)
  })
}

async function readKey(agent: MandateAgent, insert?: CryptoKeyPair): Promise<CryptoKeyPair | undefined> {
  const id = storageId(agent)
  const db = await openVault()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', insert ? 'readwrite' : 'readonly')
      const keys = tx.objectStore('keys')
      if (insert) keys.add(insert, id)
      const request = keys.get(id)
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(new Error('Approval key storage changed. Reload this page to check the saved key.'))
    })
  } finally {
    db.close()
  }
}

async function exported(pair: CryptoKeyPair) {
  const key = pair.privateKey
  if (key.extractable || key.type !== 'private' || key.algorithm.name !== 'ECDSA' ||
    (key.algorithm as EcKeyAlgorithm).namedCurve !== 'P-256' || !key.usages.includes('sign'))
    throw new Error('Your saved approval key is unavailable. Use the original browser profile.')
  return base64url(await crypto.subtle.exportKey('spki', pair.publicKey))
}

export async function publicApprovalKey(agent: MandateAgent, create = false): Promise<string | undefined> {
  const pair = await readKey(agent)
  if (pair) return exported(pair)
  if (!create || agent.approvalKey) return
  const generated = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  await readKey(agent, generated)
  const saved = await readKey(agent)
  if (!saved) throw new Error('This browser could not keep the new approval key.')
  return exported(saved)
}

export async function signMandate(
  agent: MandateAgent, rule: WeeklyRule, operation: WeeklyCommand['operation'], challenge: string,
) {
  const pair = await readKey(agent)
  if (!pair || await exported(pair) !== agent.approvalKey)
    throw new Error('Use the browser profile with the registered approval key.')
  const payload = new TextEncoder().encode(mandatePayload(agent, rule, operation, challenge))
  const algorithm = { name: 'ECDSA', hash: 'SHA-256' }
  const signature = await crypto.subtle.sign(algorithm, pair.privateKey, payload)
  if (!await crypto.subtle.verify(algorithm, pair.publicKey, signature, payload))
    throw new Error('The saved approval key failed verification.')
  return base64url(signature)
}
