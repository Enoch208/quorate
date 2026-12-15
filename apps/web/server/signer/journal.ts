import { createPublicKey, verify } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { check, FiberError, testnetChain } from '../fiber/rpc.ts'
import { approvalOrigin, ownerOnly, type SignerConfig } from './config.ts'
import { type Approval, digest, match } from './request.ts'

export type Decision = 'approved' | 'refused'

function publicKey(spki: unknown) {
  check(typeof spki === 'string' && /^[A-Za-z0-9+/]{122}==$/.test(spki), 'SIGNER_KEY')
  const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' })
  check(key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
    && key.export({ type: 'spki', format: 'der' }).toString('base64') === spki, 'SIGNER_KEY')
  return key
}

export function journal(path: string, config: SignerConfig) {
  const binding = [testnetChain, config.player.key, config.venue.key, config.actor, config.port]
  if (config.publicOrigin !== undefined) binding.push(approvalOrigin(config))
  if (!existsSync(path)) writeFileSync(path, '', { mode: 0o600, flag: 'wx' })
  ownerOnly(path)
  const db = new DatabaseSync(path, { enableDoubleQuotedStringLiterals: false })
  db.exec(`
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1), identity TEXT NOT NULL, device TEXT);
    CREATE TABLE IF NOT EXISTS decisions(hash TEXT PRIMARY KEY, game TEXT NOT NULL, terms TEXT NOT NULL,
      principal TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('approved','refused')),
      challenge TEXT NOT NULL UNIQUE, signature TEXT NOT NULL, recorded_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS incoming(hash TEXT PRIMARY KEY, principal TEXT NOT NULL);
  `)
  const identity = digest(JSON.stringify(binding))
  db.prepare('INSERT OR IGNORE INTO binding VALUES(1,?,NULL)').run(identity)
  if (db.prepare('SELECT identity FROM binding WHERE id=1').get()?.identity !== identity) {
    db.close()
    throw new FiberError('SIGNER_IDENTITY')
  }

  function device() {
    const key = db.prepare('SELECT device FROM binding WHERE id=1').get()?.device
    check(key === null || typeof key === 'string', 'SIGNER_KEY')
    return key
  }

  function pair(code: unknown, spki: unknown) {
    check(typeof code === 'string' && match(code, config.pairingCode) && typeof spki === 'string', 'SIGNER_PAIR')
    publicKey(spki)
    check(db.prepare('UPDATE binding SET device=? WHERE id=1 AND device IS NULL').run(spki).changes === 1, 'SIGNER_PAIRED')
  }

  function verifySignature(challenge: string, signature: unknown) {
    const key = publicKey(device())
    check(typeof signature === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(signature) &&
      verify('sha256', Buffer.from(challenge), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64')),
    'SIGNER_SIGNATURE')
    return signature
  }

  const terms = (a: Approval) => digest(JSON.stringify([a.request.slot, a.request.limit, a.request.late]))
  function record(a: Approval, decision: Decision, challenge: string, signature: string) {
    const { game, hash } = a.request
    check(db.prepare('INSERT OR IGNORE INTO decisions VALUES(?,?,?,?,?,?,?,?)').run(
      hash, game, terms(a), a.transfer.amount.toString(), decision, challenge, signature, Date.now(),
    ).changes === 1, 'SIGNER_REPLAY')
  }

  function previous(game: string) {
    return db.prepare("SELECT hash, terms, principal FROM decisions WHERE game=? AND decision='approved' ORDER BY rowid")
      .all(game).map(row => ({ hash: String(row.hash), terms: String(row.terms), amount: BigInt(String(row.principal)) }))
  }

  function status(hash: string) {
    return db.prepare('SELECT decision FROM decisions WHERE hash=?').get(hash)?.decision ?? 'pending'
  }

  function incoming(hash: string) {
    return db.prepare('SELECT principal FROM incoming WHERE hash=?').get(hash)?.principal
  }

  function register(hash: string, amount: bigint) {
    db.prepare('INSERT OR IGNORE INTO incoming VALUES(?,?)').run(hash, amount.toString())
    check(incoming(hash) === amount.toString(), 'SIGNER_REFUND')
  }

  return { status, device, pair, record, terms, previous, verifySignature, incoming, register, close: () => db.close() }
}

export type Journal = ReturnType<typeof journal>
