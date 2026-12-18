import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createECDH } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { identities } from '../../apps/web/server/payments/config.ts'
import { create, secret } from './files.mjs'
import { outstanding, trialProfiles } from './trial-preflight.mjs'

function setup(t) {
  const dir = mkdtempSync(`${tmpdir()}/quorate-trial-`)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const nodes = Object.fromEntries(identities.map((actor, i) => [actor, {
    key: createECDH('secp256k1').generateKeys('hex', 'compressed'), url: `http://127.0.0.1:${18000 + 2 * i}`,
  }]))
  nodes.P10.token = secret(32)
  const codes = Object.fromEntries(identities.map(actor => [actor, secret(32)]))
  const common = {
    device: true, chain: testnetChain, database: 'postgres:///example', nodes,
    phoneOrigin: 'https://pilot.invalid:8743', walletOrigin: 'https://pilot.invalid:8744',
  }
  const venue = { ...common, operatorDesk: true, key: secret(32), codes }
  const practice = {
    ...common, inventory: { mode: 'operator', practice: true, resource: 'Practice', timeZone: 'UTC', endsAt: '2099-05-05T23:00:00Z' },
    slot: { venue: 'Practice', deadline: '2099-05-05T20:00:00Z', startsAt: '2099-05-05T21:00:00Z' },
    practiceDigest: secret(32), key: secret(32),
    codes: Object.fromEntries(identities.map(actor => [actor, actor === 'P10' ? codes.P10 : secret(32)])),
  }
  const files = (p = practice, v = venue) => ({
    QUORATE_FIBER_CONFIG: create(`${dir}/${secret()}`, v),
    QUORATE_PRACTICE_CONFIG: create(`${dir}/${secret()}`, p),
  })
  return { venue, practice, files }
}

test('the trial requires a distinct owner-only venue profile with the same paired wallet as practice', t => {
  const { venue, practice, files } = setup(t)
  const env = files()
  assert.equal(trialProfiles(env).venue.operatorDesk, true)
  assert.throws(() => trialProfiles({ QUORATE_FIBER_CONFIG: env.QUORATE_FIBER_CONFIG }))
  assert.throws(() => trialProfiles({ ...env, QUORATE_JUDGE_CONFIG: env.QUORATE_PRACTICE_CONFIG }))
  assert.throws(() => trialProfiles(files(practice, practice)))
  assert.throws(() => trialProfiles(files({ ...practice, database: 'postgres:///other' })))
  assert.throws(() => trialProfiles(files({ ...practice, codes: { ...practice.codes, P10: secret(32) } })))
  const replaced = structuredClone(venue)
  replaced.nodes.P10.token = secret(32)
  assert.throws(() => trialProfiles(files(practice, replaced)))
  chmodSync(env.QUORATE_PRACTICE_CONFIG, 0o644)
  assert.throws(() => trialProfiles(env))
})

test('the trial rejects duplicated or remote endpoints before sending any request', t => {
  const { venue, practice, files } = setup(t)
  assert.equal(venue.nodes, practice.nodes)
  for (const url of [venue.nodes.P02.url, 'https://10.0.0.1:18002']) {
    venue.nodes.P01.url = url
    assert.throws(() => trialProfiles(files()))
  }
  venue.nodes.P01.url = 'http://127.0.0.1:18002'
  venue.nodes.P01.key = venue.nodes.P02.key
  assert.throws(() => trialProfiles(files()))
})

test('outstanding returns exclude releases and completed payments, including a split still in flight', () => {
  assert.deepEqual(outstanding([{ engine: { legs: [
    { kind: 'hold', status: 'held', amount: 900000000n },
    { kind: 'hold', status: 'released', amount: 100000000n },
    { kind: 'hold', status: 'paid', amount: 720000000n },
    { kind: 'refund', status: 'paid', amount: 180000000n },
    { kind: 'refund', status: 'pending', amount: 80000000n },
    { kind: 'compensation', status: 'new', amount: 720000000n },
  ] } }]), { pendingHolds: 1, refundsDue: 2, dueTestCKB: '8.00' })
})

test('bad private config or an attempted mutation yields a redacted nonzero exit', () => {
  const cli = fileURLToPath(new URL('./trial-preflight.mjs', import.meta.url))
  const env = { QUORATE_FIBER_CONFIG: '/missing/private-canary', QUORATE_PRACTICE_CONFIG: '/other/private-canary' }
  for (const args of [[], ['--apply']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /Trial check incomplete/)
    assert.doesNotMatch(result.stderr, /private-canary|ENOENT|Error:/)
  }
})
