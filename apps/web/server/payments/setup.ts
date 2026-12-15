import { type ChildProcess, spawn } from 'node:child_process'
import { createCipheriv, createECDH, createHash, createHmac, randomBytes, scryptSync } from 'node:crypto'
import { accessSync, closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const tools = fileURLToPath(new URL('../../.data/fiber-tools/', import.meta.url))
const executable = join(tools, 'fnn')
const template = join(tools, 'config/testnet/config.yml')
// SHA-256 of fnn inside the official v0.11.0-rc2 portable archives.
// The deployment host selects its own executable independently of the manifest.
const host = `${process.platform}-${process.arch}`
const binaries = new Map([
  ['darwin-arm64', 'ada8631c5d70371e37c9cba5cabd57ed06e42e66de5c2880fc6abe27d1fb29f6'],
  ['linux-x64', '1e2258c2738b496866e1978adec6b2acec46f7dda48e94c160a27a53e60f47fb'],
  ['linux-arm64', '5f48aba30670b4d36d145613a4dab840cd99dc7636c0a311375d46082f60a4ae'],
])
const configSha = '900c814da59fd7b8a8966453297ef9f33cc4f75dc8b3ff56065b5a59a9a27cdc'
const exclusive = { mode: 0o600, flag: 'wx' }
const children = new Set<ChildProcess>()
let stopping = false

export function distribution(platform: string) {
  const sha = binaries.get(platform)
  if (!sha) throw new Error('Unsupported FNN platform.')
  return sha
}

function check(path: string, directory = false) {
  const stat = lstatSync(path)
  if ((directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
    (stat.mode & 0o077) || stat.uid !== process.getuid?.()) {
    throw new Error('Expected private, locally owned node files.')
  }
  return stat
}

// Refuse to let RocksDB initialise an empty store beside existing keys.
// This checks file layout only. Compare the entire offline copy separately.
export function checkStore(store: string) {
  check(store, true)
  const pointer = join(store, 'CURRENT')
  if (check(pointer).size > 64) throw new Error('Invalid channel store pointer.')
  const current = readFileSync(pointer, 'utf8')
  if (!/^MANIFEST-[0-9]+\n$/.test(current) || !check(join(store, current.trim())).size)
    throw new Error('Missing or invalid channel store manifest.')
}

function verified(path: string, expected: string) {
  const bytes = readFileSync(path)
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Unexpected FNN distribution.')
  return bytes
}

function configuration(text: string, rpc: number) {
  return text
    .replace('/ip4/0.0.0.0/tcp/8228', `/ip4/127.0.0.1/tcp/${rpc + 1}`)
    .replace('127.0.0.1:8227', `127.0.0.1:${rpc}`)
    .replace(/ {2}bootnode_addrs:[\s\S]*? {2}chain: testnet/, [
      '  bootnode_addrs: []', '  announce_listening_addr: false', '  store_sync_writes: true',
      '  auto_accept_channel_ckb_funding_amount: 0', '  chain: testnet',
    ].join('\n'))
    .replace('\nrpc:\n', '\nrpc:\n  cors_enabled: false\n')
}

function privateScalar() {
  const key = createECDH('secp256k1')
  key.generateKeys()
  const scalar = key.getPrivateKey()
  const bytes = Buffer.alloc(32)
  scalar.copy(bytes, 32 - scalar.length)
  scalar.fill(0)
  return bytes
}

function encryptedWallet(password: string) {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = scryptSync(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 })
  const secret = privateScalar()
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    return Buffer.concat([Buffer.of(0), salt, iv, cipher.update(secret), cipher.final(), cipher.getAuthTag()])
  } finally {
    key.fill(0)
    secret.fill(0)
  }
}

function prepare(path: string, config: string, password: string, restart: boolean) {
  const ckb = join(path, 'ckb')
  const fiber = join(path, 'fiber')
  const file = join(path, 'config.yml')
  if (restart) {
    for (const dir of [path, ckb, fiber]) check(dir, true)
    for (const key of [file, join(ckb, 'key'), join(fiber, 'sk')])
      if (!check(key).size) throw new Error('Incomplete node identity.')
    if (readFileSync(file, 'utf8') !== config) throw new Error('Node configuration changed.')
    checkStore(join(fiber, 'store'))
    return
  }
  for (const dir of [path, ckb, fiber]) mkdirSync(dir, { mode: 0o700 })
  writeFileSync(file, config, exclusive)
  writeFileSync(join(ckb, 'key'), encryptedWallet(password), exclusive)
  const identity = privateScalar()
  try {
    writeFileSync(join(fiber, 'sk'), identity, { mode: 0o400, flag: 'wx' })
  } finally {
    identity.fill(0)
  }
}

function stop(failure = false) {
  if (stopping) return
  stopping = true
  if (failure) {
    process.exitCode = 1
    process.stderr.write('Testnet startup failed. Check the private directory, password, ports and node logs.\n')
  }
  for (const child of children) child.kill('SIGTERM')
}

function start(path: string, password: string) {
  const log = openSync(join(path, 'fnn.log'), constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600)
  try {
    check(join(path, 'fnn.log'))
    const child = spawn(executable, ['-c', join(path, 'config.yml'), '-d', path], {
      cwd: path,
      env: { NODE_ENV: process.env.NODE_ENV, HOME: path, FIBER_SECRET_KEY_PASSWORD: password, RUST_LOG: 'warn', TOKIO_WORKER_THREADS: '2' },
      stdio: ['ignore', log, log],
    })
    children.add(child)
    child.on('error', () => stop(true))
    child.on('close', () => {
      children.delete(child)
      stop(true)
    })
  } finally {
    closeSync(log)
  }
}

export function manifestRecord(
  profile: string, base: number, salt: string, source: string, publicKey: string | undefined, sign: (data: string) => string,
) {
  if (typeof salt !== 'string' || !/^[a-f0-9]{64}$/.test(salt)) throw new Error('Invalid testnet manifest.')
  const tag = sign(JSON.stringify([profile, base, salt, distribution(source), ...(profile === 'signer' ? [publicKey] : [])]))
  return JSON.stringify({ profile, base, salt, tag })
}

// Native key decryption uses a large temporary memory allocation. Avoid
// overlapping eleven allocations on a shared Linux host during recovery.
async function waitForNode(port: number) {
  const { localInfo } = await import('../fiber/rpc.ts')
  const until = Date.now() + 90_000
  while (!stopping && Date.now() < until) {
    try {
      await localInfo(`http://127.0.0.1:${port}`)
      return
    } catch {
      await wait(350)
    }
  }
  if (!stopping) throw new Error('Node startup timed out.')
}

async function main() {
  process.umask(0o077)
  const { values } = parseArgs({ options: {
    directory: { type: 'string' }, profile: { type: 'string' },
    'rpc-public-key': { type: 'string' },
    'source-platform': { type: 'string' }, 'verify-only': { type: 'boolean', default: false },
    'base-port': { type: 'string', default: '18000' }, restart: { type: 'boolean', default: false },
  } })
  const { directory, profile, restart } = values
  const base = Number(values['base-port'])
  const publicKey = values['rpc-public-key']
  const signer = profile === 'signer'
  if (!directory || !isAbsolute(directory) || (!signer && profile !== 'pair' && profile !== 'full') ||
    (!restart && (values['source-platform'] !== undefined || values['verify-only'])) ||
    (signer ? !/^ed25519\/[0-9a-f]{64}$/.test(publicKey ?? '') : publicKey !== undefined) ||
    !Number.isInteger(base) || base < 1024 || base > 65514 || process.stdin.isTTY) {
    throw new Error('Choose a profile, private directory, base port and noninteractive password input.')
  }
  verified(executable, distribution(host))
  accessSync(executable, constants.X_OK)
  const yaml = verified(template, configSha).toString()
  const secret = readFileSync(0, 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('Expected 32 random bytes encoded as lowercase hex.')
  const manifest = join(directory, 'testnet.json')
  const sign = (data: string) => createHmac('sha256', Buffer.from(secret, 'hex')).update(data).digest('hex')
  if (restart) {
    check(directory, true)
    check(manifest)
  } else mkdirSync(directory, { mode: 0o700 })
  const salt = restart ? JSON.parse(readFileSync(manifest, 'utf8')).salt : randomBytes(32).toString('hex')
  const record = manifestRecord(profile, base, salt, values['source-platform'] ?? host, publicKey, sign)
  if (restart && readFileSync(manifest, 'utf8') !== record) throw new Error('Unexpected testnet profile.')
  const nodes = Array.from({ length: signer ? 1 : profile === 'pair' ? 2 : 11 }, (_, i) => {
    const actor = signer ? 'P10' : i ? `P${String(i).padStart(2, '0')}` : 'V'
    const password = sign(`fnn/${salt}/${actor}`)
    const path = join(directory, actor)
    const config = configuration(yaml, base + 2 * i)
    prepare(path, signer ? config.replace('\nrpc:\n', `\nrpc:\n  biscuit_public_key: "${publicKey}"\n`) : config, password, restart)
    return { path, password }
  })
  if (values['verify-only']) {
    process.stdout.write(`Verified FNN release, profile and local file layout for ${nodes.length} nodes. No nodes started.\n`)
    return
  }
  if (!restart) writeFileSync(manifest, record, exclusive)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop())
  for (const [i, node] of nodes.entries()) {
    if (stopping) return
    start(node.path, node.password)
    if (process.platform === 'linux' && profile === 'full') await waitForNode(base + i * 2)
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch {
    stop(true)
  }
}
