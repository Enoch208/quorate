import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'

const spki = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2vKVMX4gBerQaWMPnvJCMloROMToskFKzLVeYBIWufuh7diTCuYVDbw/ROhGchgv6opSav6cp1VYRcvCy2eHIQ=='
const key = createPublicKey({ type: 'spki', format: 'der', key: Buffer.from(spki, 'base64') })
const read = name => readFileSync(new URL(name, import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const observations = []
const balances = []
for (const game of ['B', 'A', 'A0']) {
  const file = read(game + '.json')
  const { report, signature } = JSON.parse(read(game + '.audit.json'))
  assert(verify('sha256', Buffer.from(JSON.stringify(report)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64')))
  assert.equal(report.schema, 'quorate-wallet-audit-v1')
  assert.equal(report.network, 'CKB testnet')
  assert.equal(report.game, game)
  assert.equal(hash(file), report.sha256)
  const record = JSON.parse(file)
  assert.equal(record.game, game)
  assert.equal(record.observations.length, 2 * report.transfers)
  for (const e of record.observations) observations.push([game, ...Object.values(e)].join(','))
  for (const b of record.balances) balances.push([game, ...Object.values(b)].join(','))
  process.stdout.write(game + '   Quorate signature valid   ' + report.auditedAt + '   ' + report.run + '\n')
}
for (const [name, rows] of [['observations', observations], ['balances', balances]]) {
  const data = read(name + '.csv').toString().trimEnd().split('\n')
  assert.deepEqual(data.slice(1), rows)
}
process.stdout.write('Both CSVs match the signed files. These signatures belong to Quorate.\n')
