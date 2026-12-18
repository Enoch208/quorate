import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { recoverySummary } from '../apps/web/lib/recovery.ts'

const data: Parameters<typeof recoverySummary>[0] = JSON.parse(readFileSync('apps/web/public/evidence-data/recovery.json', 'utf8'))

test('recorded local campaign has distinct trials and a balanced result for each checkpoint', () => {
  const { groups, verified } = recoverySummary(data)
  assert.equal(verified, 100)
  assert.deepEqual(groups.map(g => g.count), [33, 33, 34])
  assert.equal(data.runs.reduce((total, run) => total + run.final.transfers, 0), 1792)
})

test('a missing game, repeated ID, inflated credit or hidden partial collection invalidates the recording', () => {
  for (const change of [
    (s: typeof data) => s.runs.pop(),
    (s: typeof data) => { s.runs[1].run = s.runs[0].run },
    (s: typeof data) => { s.runs[2].final.returned = '16.20' },
    (s: typeof data) => { s.runs[1].checkpoint.walletTransfers = 0 },
    (s: typeof data) => { s.runs[2].checkpoint.due = '0.00' },
    (s: typeof data) => { s.runs[2].fault = 'other' },
    (s: typeof data) => { s.runs[2].recoveryMs = -1 },
    (s: typeof data) => { s.mode = 'Live wallets' },
  ]) {
    const copy = structuredClone(data)
    change(copy)
    assert.throws(() => recoverySummary(copy), /Incomplete recovery recording/)
  }
})
