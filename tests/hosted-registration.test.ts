import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { registrationServer } from '../apps/web/server/hosted/register.ts'

const binding = { root: `02${'a'.repeat(64)}`, trampoline: `03${'b'.repeat(64)}`, tenant: 'test-tenant', bearer: 'f'.repeat(64) }
const proof = { root_signer_pubkey: binding.root, request_id: `0x${'a'.repeat(64)}`, signature: 'e'.repeat(128), signed_at: `0x${Date.now().toString(16)}` }

test('only the bound SDK registration reaches the verified provider', async t => {
  const calls: string[] = []
  let wrong = false
  const server = registrationServer(binding, {
    async verify() { calls.push('verify'); return 0n },
    async rpc(method, request) {
      calls.push(method)
      assert.deepEqual(request, proof)
      return {
        tenant: { tenant_id: wrong ? 'another' : binding.tenant, root_signer_pubkey: binding.root, invoice_pubkey: `02${'d'.repeat(64)}` },
        access_token: 'tenant-token'.repeat(10), expires_at_ms: `0x${(Date.now() + 120_000).toString(16)}`,
        extra: 'service-private',
      }
    },
  })
  t.after(() => { server.close() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const { port } = address
  function send(fields: object, headers = {}, path = '/register') {
    return fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST', body: JSON.stringify(fields),
      headers: { Authorization: `Bearer ${binding.bearer}`, 'Content-Type': 'application/json', ...headers },
    })
  }
  for (const fields of [
    { ...proof, signed_at: '0x1' }, { ...proof, signed_at: '0xffffffffffffffff' },
    { ...proof, root_signer_pubkey: binding.trampoline }, { ...proof, method: 'node_info' },
    { ...proof, signature: 'e'.repeat(2000) }, { ...proof, request_id: 'invalid' },
  ]) assert.equal((await send(fields)).status, 403)
  assert.equal((await send(proof, { Authorization: 'Bearer wrong' })).status, 403)
  assert.equal((await send(proof, { Origin: 'https://example.org' })).status, 403)
  assert.equal((await send(proof, {}, '/rpc')).status, 403)
  assert.deepEqual(calls, [])
  const response = await send(proof)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Object.keys(await response.json()).sort(), ['access_token', 'expires_at_ms', 'tenant'])
  assert.deepEqual(calls, ['verify', 'lsp_register_tenant'])
  wrong = true
  const rejected = await send(proof)
  assert.equal(rejected.status, 502)
  assert.doesNotMatch(await rejected.text(), /tenant-token|service-private/)
})
