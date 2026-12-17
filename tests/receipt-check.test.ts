import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { reconcileReceipt, type RecordedGame, verifyRecording } from '../apps/web/lib/receipt-check.ts'
import { signedReview } from '../apps/web/lib/receipt-signature.ts'

function receipt(game: RecordedGame) {
  const root = 'apps/web/public/evidence-data/' + game
  const source = readFileSync(root + '.json')
  const record = JSON.parse(source.toString())
  const bytes = new Uint8Array(source).buffer
  const audit = JSON.parse(readFileSync(root + '.audit.json', 'utf8'))
  return { record, audit, bytes }
}

test('all three managed rehearsals match the pinned Quorate key, the domain prices and both balances', async () => {
  const results = []
  for (const game of ['A0', 'A', 'B'] as const) {
    const { record, bytes, audit } = receipt(game)
    const report = await verifyRecording(game, bytes, audit)
    assert.equal(report.observations, 2 * report.transfers)
    assert.equal(record.balances.length, game === 'B' ? 30 : 20)
    assert.equal(report.players.length, game === 'A0' ? 9 : 10)
    assert.equal(report.players.filter(p => p.repaid === '1.80').length, game === 'B' ? 8 : 0)
    for (const row of report.players) assert.equal(row.net, game === 'A0' ? '0.00' : '7.20')
    results.push([report.transfers, report.collected, report.released, report.repaid, report.retained])
  }
  assert.deepEqual(results, [
    [23, '0.00', '77.40', '0.00', '0.00'],
    [24, '72.00', '12.60', '0.00', '72.00'],
    [34, '86.40', '0.00', '14.40', '72.00'],
  ])
})

test('wrong signer, changed claims, altered files and cross-game audit swaps fail closed', async () => {
  const { audit, bytes } = receipt('B')
  const other = receipt('A').audit
  await assert.rejects(verifyRecording('B', bytes, other))
  await assert.rejects(verifyRecording('B', bytes, { ...audit, signature: other.signature }))
  await assert.rejects(signedReview(audit, 'B', audit.report.sha256, 33))
  for (const key of Object.keys(audit.report)) {
    const copy = structuredClone(audit)
    copy.report[key] += 'x'
    await assert.rejects(verifyRecording('B', bytes, copy))
  }
  new Uint8Array(bytes)[0] ^= 1
  await assert.rejects(verifyRecording('B', bytes, audit))
})

test('a valid file structure cannot hide unmatched endpoints, extra principal, missing refunds or bad snapshots', () => {
  const { record } = receipt('B')
  for (const [table, index, key, change] of [
    ['observations', 0, 'from', 'P02'], ['observations', 0, 'amount', '8.00'],
    ['observations', 0, 'fee', '0.01'], ['observations', 0, 'receiver', 'Paid'],
    ['observations', 1, 'ref', 'T001'], ['balances', 0, 'in_flight_test_ckb', '0.10'],
    ['balances', 1, 'venue_test_ckb', '0.00'], ['balances', 2, 'player_test_ckb', '0.00'],
  ] as const) {
    const copy = structuredClone(record)
    copy[table][index][key] = change
    assert.throws(() => reconcileReceipt('B', copy))
  }
  record.observations.pop()
  assert.throws(() => reconcileReceipt('B', record))
})
