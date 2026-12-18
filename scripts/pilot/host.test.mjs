import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { digest, identities, login } from '../../apps/web/server/payments/config.ts'
import { create, json, pinned } from './files.mjs'
import { currentPractice, personal, profiles } from './device.mjs'

const origin = port => `https://host.invalid:${port}`
function setup(t) {
  const root = mkdtempSync(`${realpathSync(tmpdir())}/pilot-`)
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = `${root}/device/user`
  mkdirSync(dir, { recursive: true })
  mkdirSync(`${root}/nodes`)
  const file = `${dir}/device.json`
  const node = port => ({
    key: createECDH('secp256k1').generateKeys('hex', 'compressed'),
    url: `http://127.0.0.1:${port}`,
  })
  const source = {
    chain: testnetChain, database: 'postgres:///example',
    nodes: Object.fromEntries(identities.map((id, i) => [id, node(18000 + i * 2)])),
  }
  const nodes = { V: source.nodes.V, P10: { ...node(18591), token: randomBytes(32).toString('hex') } }
  const template = {
    slot: { deadline: '2027-03-07T16:00:00Z', startsAt: '2027-03-07T17:00:00Z' },
    inventory: { practice: true, mode: 'operator', timeZone: 'UTC', endsAt: '2027-03-07T18:00:00Z' },
  }
  create(`${root}/nodes/profile.json`, source)
  create(`${root}/template.json`, template)
  return { root, dir, file, nodes, source, template }
}

test('an older receipt updated by the worker cannot replace the current invitation', () => {
  const old = { engine: { state: 'unfilled', legs: [] } }
  const active = { engine: { state: 'open', legs: [] } }
  assert.equal(currentPractice([old, active]), active)
  assert.equal(currentPractice([active, old]), active)
  assert.equal(currentPractice([old]), old)
  assert.equal(currentPractice([]), undefined)
})

test('restart preserves both desk identities, isolates grants and refuses a substituted wallet', t => {
  const { dir, file, nodes, source, template } = setup(t)
  create(file, { origin: origin(8744), phoneOrigin: origin(8743) })
  const open = () => profiles(dir, file, source, template, nodes)
  const { practice, venue, access } = open()
  const resumed = open()
  assert.equal(resumed.practice.pool, practice.pool)
  assert.equal(resumed.venue.pool, venue.pool)
  assert.deepEqual(resumed.access, access)
  assert.notEqual(practice.pool, venue.pool)
  assert.equal(venue.slot, null)
  assert.equal(practice.inventory.practice, true)
  assert.equal(venue.nodes.P11.key, source.nodes.P10.key)
  assert.equal(venue.nodes.P10.key, nodes.P10.key)
  assert.equal(venue.codes.P10, digest(access.p10Code))
  assert.equal(login(venue, access.p10Code), null)
  assert.equal(login(practice, access.venueCode, true), null)
  assert.equal(login(venue, access.practiceCode, true), null)
  assert(login(practice, access.practiceCode, true)?.endsWith('.practice'))
  assert(login(venue, access.venueCode)?.startsWith('V.'))
  assert.equal(Object.keys(access.playerCodes).length, 10)
  assert(!access.playerCodes.P10 && !access.playerCodes.V)
  nodes.P10.token = randomBytes(32).toString('hex')
  assert.throws(open)
  unlinkSync(`${dir}/codes.json`)
  assert.throws(open)
})

test('restarts cannot issue a new grant when a journal or a pinned configuration disappears', async t => {
  const { root, dir, file } = setup(t)
  let starts = 0
  const boot = () => personal({ root, origin, tls: { bind: '100.64.0.1' }, child: () => starts++ })
  await boot()
  const code = json(file).code
  await boot()
  assert.equal(json(file).code, code)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  create(`${file}.started`, true)
  await assert.rejects(boot)
  create(`${dir}/codes.json`, {})
  unlinkSync(file)
  await assert.rejects(boot)
  assert.equal(starts, 2)
})

test('pinned files are private and immutable across retries', t => {
  const { file } = setup(t)
  pinned(file, { name: 'approved' })
  assert.throws(() => pinned(file, { name: 'different' }))
  assert.throws(() => create(file, {}))
  assert.equal(json(file).name, 'approved')
  chmodSync(file, 0o644)
  assert.throws(() => json(file))
})
