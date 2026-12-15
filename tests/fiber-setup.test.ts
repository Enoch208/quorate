import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkStore, distribution, manifestRecord } from '../apps/web/server/payments/setup.ts'

const mac = 'ada8631c5d70371e37c9cba5cabd57ed06e42e66de5c2880fc6abe27d1fb29f6'

test('FNN pins the extracted portable executable for each supported host', () => {
  assert.equal(distribution('darwin-arm64'), mac)
  assert.equal(distribution('linux-x64'), '1e2258c2738b496866e1978adec6b2acec46f7dda48e94c160a27a53e60f47fb')
  assert.equal(distribution('linux-arm64'), '5f48aba30670b4d36d145613a4dab840cd99dc7636c0a311375d46082f60a4ae')
  for (const platform of ['linux', 'darwin-x64', 'linux-x86_64', mac, 'toString', ''])
    assert.throws(() => distribution(platform), /Unsupported/)
})

test('migration preserves the original Mac manifest, base port and signer binding', () => {
  const salt = randomBytes(32).toString('hex')
  const secret = randomBytes(32)
  const sign = (data: string) => createHmac('sha256', secret).update(data).digest('hex')
  const base = 18400
  for (const profile of ['full', 'pair', 'signer']) {
    const publicKey = profile === 'signer' ? `ed25519/${randomBytes(32).toString('hex')}` : undefined
    const tag = sign(JSON.stringify([profile, base, salt, mac, ...(publicKey ? [publicKey] : [])]))
    const original = JSON.stringify({ profile, base, salt, tag })
    const record = (source: string) => manifestRecord(profile, base, salt, source, publicKey, sign)
    assert.equal(record('darwin-arm64'), original)
    assert.notEqual(record('linux-x64'), original)
    assert.notEqual(record('linux-arm64'), original)
    assert.throws(() => record(mac), /Unsupported/)
    assert.notEqual(manifestRecord(profile, base + 1, salt, 'darwin-arm64', publicKey, sign), original)
    assert.throws(() => manifestRecord(profile, base, '', 'darwin-arm64', publicKey, sign), /manifest/)
    if (publicKey) assert.notEqual(manifestRecord(profile, base, salt, 'darwin-arm64', 'other', sign), original)
  }
})

function scratch(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'quorate-fnn-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('restart rejects missing, incomplete or redirected RocksDB metadata', t => {
  const root = scratch(t)
  const store = join(root, 'store')
  const current = join(store, 'CURRENT')
  const manifest = join(store, 'MANIFEST-000011')
  const write = (path: string, value: string) => writeFileSync(path, value, { mode: 0o600 })
  assert.throws(() => checkStore(store))
  mkdirSync(store, { mode: 0o700 })
  assert.throws(() => checkStore(store))
  write(current, 'MANIFEST-000011\n')
  assert.throws(() => checkStore(store))
  write(manifest, '')
  assert.throws(() => checkStore(store))
  write(manifest, 'metadata')
  checkStore(store)
  const other = join(root, 'MANIFEST-000012')
  write(other, 'metadata')
  symlinkSync(other, join(store, 'MANIFEST-000012'))
  for (const value of ['../MANIFEST-000012\n', 'MANIFEST-000012\n', 'MANIFEST-000011', 'a'.repeat(80)]) {
    write(current, value)
    assert.throws(() => checkStore(store))
  }
  write(current, 'MANIFEST-000011\n')
  chmodSync(manifest, 0o644)
  assert.throws(() => checkStore(store))
})

test('migration flags cannot initialise an empty node or leak input on failure', t => {
  const directory = join(scratch(t), 'nodes')
  const script = fileURLToPath(new URL('../apps/web/server/payments/setup.ts', import.meta.url))
  const input = randomBytes(32).toString('hex')
  for (const args of [['--verify-only'], ['--source-platform', 'darwin-arm64']]) {
    const result = spawnSync(process.execPath, [script, '--profile', 'pair', '--directory', directory, ...args], {
      input, encoding: 'utf8', timeout: 3000,
    })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert(!result.stderr.includes(input))
    assert(!existsSync(directory))
  }
})
