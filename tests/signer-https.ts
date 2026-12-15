import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:https'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { startSigner } from '../apps/web/server/signer/index.ts'
import { walletLink } from '../apps/web/server/signer/request.ts'
import { rig } from './signer-fixture.ts'

export async function secureRig(t: TestContext) {
  const fixture = await rig(t)
  const { file, dir, config, origin, invoice } = fixture
  const cert = join(dir, 'localhost.crt')
  const key = join(dir, 'localhost.key')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-keyout', key, '-out', cert,
  ], { stdio: 'ignore' })
  const tls = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
    const upstream = request(origin, {
      path: req.url, method: req.method, headers: { ...req.headers, host: new URL(origin).host },
    }, response => {
      res.writeHead(response.statusCode ?? 502, response.headers)
      response.pipe(res)
    })
    upstream.on('error', () => res.writeHead(502).end())
    req.pipe(upstream)
  })
  await new Promise<void>((resolve, reject) => {
    tls.once('error', reject)
    tls.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => {
    tls.close()
    tls.closeAllConnections()
  })
  const address = tls.address()
  if (!address || typeof address === 'string') throw new Error('TLS port unavailable')
  const publicOrigin = `https://127.0.0.1:${address.port}`
  config.publicOrigin = publicOrigin
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 })
  let signer = await startSigner(file)
  t.after(() => signer.stop())
  async function restart() {
    await signer.stop()
    signer = await startSigner(file)
  }
  const make = () => walletLink(publicOrigin, config.gatewayToken, fixture.request)
  function anotherGame() {
    fixture.request.game = randomBytes(24).toString('hex')
    fixture.request.hash = `0x${randomBytes(32).toString('hex')}`
    invoice.data.payment_hash = fixture.request.hash
    return make()
  }
  return { ...fixture, restart, publicOrigin, make, anotherGame }
}
