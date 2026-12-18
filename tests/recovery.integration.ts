import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { interrupt } from './recovery/fixture.ts'
import type { Fault } from './recovery/process.ts'

const full = process.env.QUORATE_RECOVERY_CAMPAIGN === '1'
const cases: Fault[] = ['before-collection', 'lost-reply', 'three-refunds']
const plan = Array.from({ length: full ? 100 : 3 }, (_, index) => cases[index % cases.length])

test('F11 · restart interrupted payment workers with their original operation identities', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'quorate-recovery-'))
  t.diagnostic(`Local recovery evidence in ${dir}`)
  const revision = full ? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() : null
  const start = new Date().toISOString()
  const record = (event: object) => appendFileSync(join(dir, 'events.ndjson'), `${JSON.stringify(event)}\n`)
  record({ start, revision, plan })
  const pending = []
  for (const [index, fault] of plan.entries()) {
    const trial = index + 1
    record({ trial, fault, state: 'starting' })
    try {
      const resume = await interrupt(fault)
      record({ trial, fault, state: 'interrupted' })
      pending.push(resume().then(result => {
        record({ trial, state: 'verified', ...result })
        return { trial, ...result }
      }).catch((error: unknown) => {
        record({ trial, fault, state: 'unresolved' })
        t.diagnostic(String(error))
        return null
      }))
    } catch (error) {
      record({ trial, fault, state: 'checkpoint failed' })
      t.diagnostic(String(error))
    }
  }
  const runs = (await Promise.all(pending)).filter(result => result !== null)
  const verifiedAt = new Date().toISOString()
  const summary = { mode: 'Local worker processes, PostgreSQL and simulated wallets', revision, start, verifiedAt,
    planned: plan.length, verified: runs.length, runs }
  writeFileSync(join(dir, 'run.json'), `${JSON.stringify(summary)}\n`)
  t.diagnostic(`${runs.length} of ${plan.length} interrupted games reconciled.`)
  assert.equal(runs.length, plan.length)
  assert.equal(new Set(runs.map(r => r.run)).size, plan.length)
})
