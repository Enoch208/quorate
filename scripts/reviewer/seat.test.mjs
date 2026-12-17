import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { scopeFor, validPairingCode } from '../../apps/web/server/device/records.ts'
import { identify, login } from '../../apps/web/server/payments/config.ts'
import { json, secret } from '../pilot/files.mjs'
import { checkGrant, reserveOnce } from './access.mjs'
import { fixture, lock, pubkey } from './fixture.mjs'
import { activate, active, initialize, installation, openSeat, renew, startWallet } from './seat.mjs'

function seat(t, id) {
  const { root } = fixture(t, id)
  initialize(installation(root))
  return openSeat(root)
}

function bind(s, key = pubkey()) {
  startWallet(s)
  writeFileSync(`${s.device}.sqlite`, '', { mode: 0o600 })
  const db = new DatabaseSync(`${s.device}.sqlite`)
  db.exec(`CREATE TABLE binding(id INTEGER PRIMARY KEY,scope TEXT,auth TEXT,pubkey TEXT,funding TEXT);
    CREATE TABLE onboarding(id INTEGER PRIMARY KEY,funded INTEGER,invitation TEXT);
    INSERT INTO onboarding VALUES(1,0,NULL)`)
  db.prepare('INSERT INTO binding VALUES(1,?,?,?,?)').run(scopeFor(json(s.device)), secret(32), key, JSON.stringify(lock()))
  db.close()
  for (const suffix of ['.accept', '.channel']) writeFileSync(s.device + suffix, `0x${secret(32)}`, { mode: 0o600 })
}

test('only numbered, owner-only, isolated testnet installations can provision a reviewer', t => {
  const { root, source, file } = fixture(t)
  const prepare = () => installation(root)
  assert.equal(prepare().network.gatewayPort, 24057)
  for (const edits of [
    { chain: `0x${secret(32)}` }, { database: 'postgres:///quorate' }, { operatorDesk: true },
    { nodes: { ...source.nodes, P01: { ...source.nodes.P01, url: 'http://127.0.0.1:8119' } } },
  ]) {
    writeFileSync(file, JSON.stringify({ ...source, ...edits }))
    assert.throws(prepare)
  }
  writeFileSync(file, JSON.stringify(source))
  chmodSync(file, 0o644)
  assert.throws(prepare)
  chmodSync(file, 0o600)
  const network = `${root}/network.json`
  writeFileSync(network, JSON.stringify({ ...json(network), hostname: 'quorate-pilot.test.ts.net' }))
  assert.throws(prepare, /DEDICATED_TAILNET_REQUIRED/)
})

test('wrong approvals and pilot environment fail before touching a wallet and do not print paths or codes', t => {
  const s = seat(t)
  const cli = (args, env = {}) => spawnSync(process.execPath, ['scripts/reviewer/cli.mjs', ...args], {
    encoding: 'utf8', env: { QUORATE_ENABLE_TESTNET: '1', ...env },
  })
  for (const result of [
    cli(['reserve', s.dir]), cli(['accept', s.dir, '--approve-400-test-ckb']),
    cli(['wallet', s.dir], { QUORATE_FIBER_CONFIG: s.profile }),
    cli(['status', s.dir], { QUORATE_ENABLE_TESTNET: '0' }), cli(['invite', s.dir, s.grants.desk]),
  ]) {
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /INVALID_COMMAND_OR_APPROVAL|DEDICATED_TESTNET_ENVIRONMENT_REQUIRED/)
    assert(!result.stderr.includes(s.dir) && !result.stderr.includes(s.grants.desk))
  }
})

test('pair grants expire, cannot be regenerated and are pinned to the assigned private device', t => {
  const { root } = fixture(t)
  initialize(installation(root))
  const s = openSeat(root)
  const cfg = json(s.device)
  assert(validPairingCode(cfg, cfg.code))
  assert(!validPairingCode({ ...cfg, pairUntil: Date.now() }, cfg.code))
  assert.throws(() => initialize(installation(root)), /EEXIST/)
  writeFileSync(s.device, JSON.stringify({ ...cfg, phoneOrigin: cfg.origin }))
  assert.throws(() => openSeat(root), /REVIEW_BINDING_CHANGED/)
})

test('an expired unused seat can renew exactly once while keeping the original gateway and pool binding', async t => {
  const { root } = fixture(t)
  initialize(installation(root))
  const s = openSeat(root)
  const original = json(s.device)
  const env = process.env
  process.env = { ...env, QUORATE_ENABLE_TESTNET: '1' }
  t.after(() => { process.env = env })
  startWallet(s)
  writeFileSync(`${s.device}.sqlite`, '', { mode: 0o600 })
  const db = new DatabaseSync(`${s.device}.sqlite`)
  db.exec(`CREATE TABLE binding(id INTEGER PRIMARY KEY,scope TEXT,auth TEXT,pubkey TEXT,funding TEXT);
    CREATE TABLE decisions(hash TEXT); CREATE TABLE onboarding(id INTEGER PRIMARY KEY,funded INTEGER,invitation TEXT);
    INSERT INTO onboarding VALUES(1,0,NULL)`)
  db.prepare('INSERT INTO binding(id,scope) VALUES(1,?)').run(scopeFor(original))
  db.close()
  await assert.rejects(renew(s))
  t.mock.method(Date, 'now', () => original.pairUntil + 1)
  await renew(s)
  const cfg = json(openSeat(root).device)
  assert.notEqual(cfg.code, original.code)
  assert.equal(cfg.token, original.token)
  assert.equal(json(`${s.dir}/pair.json`).link, `${cfg.origin}/#pair=${cfg.code}`)
  await assert.rejects(renew(s))
})

test('sponsorship is single-use even if a grant export goes missing, and cannot target a prepared wallet', t => {
  const s = seat(t)
  bind(s)
  reserveOnce(s)
  checkGrant(s)
  const file = `${s.dir}/grant-request.json`
  assert.equal(json(file).amount, '400 test CKB')
  assert.match(json(file).recipient, /^ckt1/)
  assert.throws(() => reserveOnce(s), /GRANT_ALREADY_RESERVED/)
  writeFileSync(file, JSON.stringify({ ...json(file), amount: '500 test CKB' }))
  assert.throws(() => checkGrant(s), /CHECK_ORIGINAL_GRANT/)
  rmSync(file)
  assert.throws(() => reserveOnce(s), /GRANT_ALREADY_RESERVED/)
  startWallet(s)
  rmSync(`${s.device}.sqlite`)
  assert.throws(() => startWallet(s))
  const wrong = seat(t, '02')
  bind(wrong, wrong.source.nodes.P01.key)
  assert.throws(() => reserveOnce(wrong), /PREPARED_WALLET_FORBIDDEN/)
})

test('practice credentials are per reviewer and cannot sign in as a phone wallet or cross profiles', t => {
  const one = seat(t)
  const two = seat(t, '02')
  for (const s of [one, two]) {
    bind(s)
    const p = activate(s)
    assert(!p.standing && !p.operatorDesk && p.inventory.practice)
    assert.notEqual(p.nodes.P10.key, s.source.nodes.P10.key)
    assert.notEqual(p.key.toString('hex'), s.source.key.toString('hex'))
    assert.equal(login(p, s.grants.players.P10, true), null)
    assert.equal(login(p, s.grants.desk), null)
    assert.deepEqual(json(`${s.dir}/player.json`), { player: 'P10', code: s.grants.players.P10 })
  }
  const session = login(active(one), one.grants.desk, true)
  assert.equal(identify(active(one), session, true), 'P01')
  assert.equal(login(active(two), one.grants.desk, true), null)
  assert.equal(identify(active(two), session, true), null)
  writeFileSync(one.profile, JSON.stringify(json(two.profile)))
  assert.throws(() => active(one), /ACTIVE_REVIEW_CHANGED/)
})
