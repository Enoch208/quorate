import assert from 'node:assert/strict'
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { amount } from '../../apps/web/lib/games.ts'
import { reconcileReceipt, verifyRecording } from '../../apps/web/lib/receipt-check.ts'
import { reportKey } from '../../apps/web/lib/receipt-signature.ts'

const [auditPath, lookupPath, aliasesPath, keyPath, destination] = process.argv.slice(2)
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const audit = read(auditPath)
const lookup = read(lookupPath).transfers
const aliases = new Map(Object.entries(read(aliasesPath)).map(([id, alias]) => [alias, id]))
const stat = lstatSync(keyPath)
assert(stat.isFile() && stat.uid === process.getuid?.() && !(stat.mode & 0o077))
const key = createPrivateKey(readFileSync(keyPath))
assert.equal(createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64'), reportKey)
assert(audit.chain === 'Fiber testnet' && audit.version === '0.11.0-rc2' && audit.managed === true)
assert(audit.games.length === 3 && audit.checked === 81 && aliases.size === audit.checked)
const seen = new Set<string>()
const results = []
for (const game of ['A0', 'A', 'B'] as const) {
  const bytes = readFileSync('apps/web/public/evidence-data/' + game + '.json')
  const data = JSON.parse(bytes.toString())
  const result = reconcileReceipt(game, data)
  const leaves = []
  for (const r of data.observations) {
    if (r.status === 'held') continue
    const id = aliases.get(r.ref)
    assert(id)
    const t = lookup[id]
    assert(t.fixture === game && t.from === r.from && t.to === r.to && BigInt(t.shannons) === amount(r.amount))
    assert(/^0x[0-9a-f]{64}$/.test(t.hash) && !seen.has(t.hash))
    seen.add(t.hash)
    leaves.push(hash(JSON.stringify([t.hash, t.from, t.to, String(t.shannons), r.kind, String(amount(r.fee)), r.status, r.sender, r.receiver])))
  }
  const commitment = hash(JSON.stringify(leaves.sort()))
  const matches = audit.games.filter((g: { commitment: string }) => g.commitment === commitment)
  assert.equal(matches.length, 1)
  const [match] = matches
  assert(match.attempts === result.transfers && match.repaid === result.repaid &&
    match.released === result.released && match.collected === result.collected && !match.refused && !match.inactive)
  assert.equal(match.state, game === 'A0' ? 'unfilled' : 'booked')
  const report = {
    schema: 'quorate-wallet-audit-v1', network: 'CKB testnet', game, run: match.run, transfers: result.transfers,
    auditedAt: audit.auditedAt, commitment, sha256: hash(bytes.toString()),
  }
  const signature = sign('sha256', Buffer.from(JSON.stringify(report)), { key, dsaEncoding: 'ieee-p1363' }).toString('base64')
  await verifyRecording(game, new Uint8Array(bytes).buffer, { report, signature })
  results.push({ report, signature })
}
assert.equal(seen.size, audit.checked)
for (const receipt of results) {
  writeFileSync(join(destination, receipt.report.game + '.audit.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
}
