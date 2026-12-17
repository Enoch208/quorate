import { execFileSync } from 'node:child_process'
import { createECDH } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { digest, identities } from '../../apps/web/server/payments/config.ts'
import { create, secret } from '../pilot/files.mjs'

export const pubkey = () => createECDH('secp256k1').generateKeys('hex', 'compressed')
export const lock = () => ({
  code_hash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
  hash_type: 'type', args: `0x${secret(20)}`,
})

export function fixture(t, id = '01') {
  const parent = mkdtempSync(`${realpathSync(tmpdir())}/quorate-review-`)
  t.after(() => rmSync(parent, { force: true, recursive: true }))
  const root = `${parent}/review-${id}`
  mkdirSync(`${root}/nodes`, { mode: 0o700, recursive: true })
  const base = 24000 + Number(id) * 32
  const hostname = `quorate-review-${id}.test.ts.net`
  const cert = `${root}/tls.crt`
  const key = `${root}/tls.key`
  const ca = `${root}/openssl.cnf`
  writeFileSync(ca, `[req]
distinguished_name = subject
x509_extensions = extensions
[subject]
[extensions]
subjectAltName = DNS:${hostname}
`)
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-nodes', '-days', '1', '-config', ca, '-subj', `/CN=${hostname}`, '-keyout', key, '-out', cert], { stdio: 'ignore' })
  chmodSync(cert, 0o600)
  chmodSync(key, 0o600)
  create(`${root}/network.json`, { hostname, bind: '100.64.0.10' })
  create(`${root}/nodes/testnet.json`, { profile: 'full', base, salt: secret(32), tag: secret(32) })
  const source = {
    chain: testnetChain, database: `postgres:///quorate_review_${id}`, key: secret(32),
    nodes: Object.fromEntries(identities.map((actor, i) => [actor, { key: pubkey(), url: `http://127.0.0.1:${base + i * 2}` }])),
    codes: Object.fromEntries(identities.map(actor => [actor, digest(secret())])),
    slot: {
      venue: 'Test probe', deadline: new Date(Date.now() + 3600000).toISOString(),
      startsAt: new Date(Date.now() + 7200000).toISOString(),
    },
  }
  const file = create(`${root}/nodes/profile.json`, source)
  return { root, source, file, base, hostname }
}
