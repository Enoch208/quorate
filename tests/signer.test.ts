import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { test } from 'node:test'
import { endpoint, hex, record, testnetChain } from '../apps/web/server/fiber/rpc.ts'
import { startSigner } from '../apps/web/server/signer/index.ts'
import { journal } from '../apps/web/server/signer/journal.ts'
import { isPublicOrigin, unpack, walletLink } from '../apps/web/server/signer/request.ts'
import { wallet } from '../apps/web/server/signer/wallet.ts'
import { rig } from './signer-fixture.ts'

function device() {
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return {
    spki: key.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sign: (review: string, choice: string) => sign('sha256', Buffer.from(JSON.stringify([review, choice])),
      { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64'),
  }
}

test('each HTTPS wallet binds links, signatures and the journal to its fixed origin', async t => {
  const { file, config, link, request, state } = await rig(t)
  const publicOrigin = 'https://wallet.example.test:9443'
  const profile = { ...config, publicOrigin }
  for (const origin of [publicOrigin, 'https://wallet.example.test', 'https://[::1]:9443']) {
    assert.equal(isPublicOrigin(origin), true)
  }
  for (const origin of [
    'http://wallet.example.test', 'https://wallet.example.test:443', 'https://Wallet.example.test',
    'https://wallet.example.test:0', 'https://*.test', 'https://wallet.example.test.', 'https://user@wallet.example.test',
    `${publicOrigin}/`, `${publicOrigin}/path`, `${publicOrigin}?h`, `${publicOrigin}#x`, 'invalid',
  ]) {
    assert.equal(isPublicOrigin(origin), false)
    assert.throws(() => walletLink(origin, config.gatewayToken, request), /SIGNER_ORIGIN/)
    assert.throws(() => journal(`${file}.invalid`, { ...profile, publicOrigin: origin }), /SIGNER_ORIGIN/)
  }
  const keys = device()
  const path = `${file}.sqlite`
  const store = journal(path, profile)
  const signer = wallet(profile, store)
  signer.pair(config.pairingCode, keys.spki)
  await assert.rejects(signer.review(link, keys.spki), /SIGNER_LINK/)
  const token = walletLink(publicOrigin, config.gatewayToken, request).split('#')[1]
  const { signedData } = await signer.review(token, keys.spki)
  assert(signedData)
  const { origin, id } = JSON.parse(signedData)
  assert.equal(origin, publicOrigin)
  const other = 'https://wallet.example.test'
  const signature = keys.sign(signedData.replace(publicOrigin, other), 'approved')
  await assert.rejects(signer.decide(id, 'approved', signature), /SIGNER_SIGNATURE/)
  assert.equal(state.calls, 0)
  store.close()
  assert.throws(() => journal(path, config), /SIGNER_IDENTITY/)
  assert.throws(() => journal(path, { ...profile, publicOrigin: other }), /SIGNER_IDENTITY/)
  const reopened = journal(path, profile)
  assert.equal(reopened.device(), keys.spki)
  reopened.close()
  const local = journal(`${path}.local`, config)
  local.pair(config.pairingCode, keys.spki)
  local.close()
  assert.throws(() => journal(`${path}.local`, profile), /SIGNER_IDENTITY/)
})

test('a pinned browser must approve the exact invoice, one time even after reply loss and restart', async t => {
  const { file, config, link, state, request } = await rig(t)
  const path = `${file}.sqlite`
  const store = journal(path, config)
  const keys = device()
  const payer = wallet(config, store)
  assert.equal((await payer.review(link, null)).status, 'unpaired')
  assert.throws(() => payer.pair('wrong', keys.spki), /SIGNER_PAIR/)
  payer.pair(config.pairingCode, keys.spki)
  assert.throws(() => payer.pair(config.pairingCode, device().spki), /SIGNER_PAIRED/)
  await assert.rejects(payer.review(link, device().spki), /SIGNER_DIFFERENT_DEVICE/)
  const { signedData } = await payer.review(link, keys.spki)
  assert(signedData)
  const { id } = JSON.parse(signedData)
  await assert.rejects(payer.decide(id, 'approved', keys.sign(signedData, 'refused')), /SIGNER_SIGNATURE/)
  await assert.rejects(payer.decide(id, 'approved', device().sign(signedData, 'approved')), /SIGNER_SIGNATURE/)
  assert.equal(state.calls, 0)
  state.ambiguous = true
  const approval = keys.sign(signedData, 'approved')
  await assert.rejects(payer.decide(id, 'approved', approval), /FIBER_UNREACHABLE/)
  assert.equal(state.sent, true)
  assert.equal(store.status(request.hash), 'approved')
  await assert.rejects(payer.decide(id, 'approved', approval), /SIGNER_REPLAY/)
  store.close()
  const next = journal(path, config)
  const again = wallet(config, next)
  assert.equal((await again.review(link, keys.spki)).status, 'approved')
  await assert.rejects(again.decide(id, 'approved', approval), /SIGNER_REPLAY/)
  assert.equal(state.calls, 1)
  next.close()
})

test('a signed refusal blocks every outstanding approval for that hash', async t => {
  const { file, config, link, state } = await rig(t)
  const store = journal(`${file}.sqlite`, config)
  const keys = device()
  const payer = wallet(config, store)
  payer.pair(config.pairingCode, keys.spki)
  const first = (await payer.review(link, keys.spki)).signedData
  const second = (await payer.review(link, keys.spki)).signedData
  assert(first && second)
  assert.notEqual(first, second)
  await payer.decide(JSON.parse(first).id, 'refused', keys.sign(first, 'refused'))
  await assert.rejects(payer.decide(JSON.parse(second).id, 'approved', keys.sign(second, 'approved')), /SIGNER_REPLAY/)
  assert.equal((await payer.review(link, keys.spki)).status, 'refused')
  assert.equal(state.calls, 0)
  store.close()
})

test('payer independently rejects foreign, expired, excess and malformed requests before dispatch', async t => {
  const { file, config, make, link, state, invoice, origin, request } = await rig(t)
  const store = journal(`${file}.sqlite`, config)
  const keys = device()
  const payer = wallet(config, store)
  payer.pair(config.pairingCode, keys.spki)
  const bad = [
    make({ until: 1 }), make({ amount: '9.00', late: true }), make({ payee: config.player.key }),
    make({ limit: '10.00' }), make({ hash: `0x${randomBytes(32).toString('hex')}` }), make({ invoice: 'invalid' }),
    make({ amount: '1.00', invoice: 'fibt1000000001invalid' }), make({ slot: { ...request.slot, total: '27.00' } }),
  ]
  for (const url of bad) await assert.rejects(payer.review(url.split('#')[1], keys.spki))
  await assert.rejects(payer.review(`${link}x`, keys.spki), /SIGNER_LINK/)
  assert.throws(() => unpack(origin, 'wrong', link, request.payee), /SIGNER_LINK/)
  state.chain = 'other'
  await assert.rejects(payer.review(link, keys.spki), /FIBER_NETWORK/)
  state.chain = testnetChain
  invoice.currency = 'Fib'
  await assert.rejects(payer.review(link, keys.spki), /FIBER_INVOICE_AMOUNT/)
  assert.equal(state.calls, 0)
  store.close()
})

test('signer launch requires an authenticated player node with explicit rejection of anonymous calls', async t => {
  const { file, state } = await rig(t)
  state.anonymous = true
  await assert.rejects(startSigner(file), /SIGNER_ANONYMOUS_RPC/)
  state.anonymous = false
  state.rejection = -32000
  await assert.rejects(startSigner(file), /FIBER_RPC_NODE_INFO/)
  state.rejection = -32999
  state.chain = 'wrong'
  await assert.rejects(startSigner(file), /FIBER_NETWORK/)
  assert.equal(state.calls, 0)
})

test('the gateway limits incoming transfers to registered native testnet invoices', async t => {
  const { file, config, state } = await rig(t)
  const signer = await startSigner(file)
  try {
    const gateway = endpoint({
      key: config.player.key, token: config.gatewayToken, url: `http://127.0.0.1:${config.gatewayPort}`,
    })
    const secret = randomBytes(32)
    const hash = `0x${createHash('sha256').update(secret).digest('hex')}`
    const params = {
      payment_hash: hash, amount: hex(180000000n), currency: 'Fibt', hash_algorithm: 'sha256',
      expiry: hex(600n), final_expiry_delta: hex(9600000n), allow_mpp: false, allow_trampoline_routing: false,
    }
    const settle = { payment_hash: hash, payment_preimage: `0x${secret.toString('hex')}` }
    await assert.rejects(gateway.rpc('settle_invoice', settle), /FIBER_RPC_SETTLE_INVOICE/)
    for (const override of [{ amount: hex(900000001n) }, { currency: 'Fib' }, { allow_mpp: true }, { tenant_id: 'other' }]) {
      await assert.rejects(gateway.rpc('new_invoice', { ...params, ...override }), /FIBER_RPC_NEW_INVOICE/)
    }
    await gateway.rpc('new_invoice', params)
    await assert.rejects(gateway.rpc('settle_invoice', { ...settle, payment_preimage: hash }), /FIBER_RPC_SETTLE_INVOICE/)
    assert.deepEqual(await gateway.rpc('settle_invoice', settle), {})
    assert.equal(record(await gateway.rpc('get_invoice', { payment_hash: hash })).status, 'Paid')
    assert.equal(state.calls, 0)
  } finally {
    await signer.stop()
  }
})

test('a gateway token cannot pay, approve, settle unrelated invoices or issue non-testnet invoices', async t => {
  const { file, config, origin, state, request } = await rig(t)
  const signer = await startSigner(file)
  try {
    const token = config.gatewayToken
    const url = `http://127.0.0.1:${config.gatewayPort}`
    const gateway = endpoint({ key: config.player.key, token, url })
    await gateway.verify()
    const fields = { payment_hash: request.hash }
    assert.equal(await gateway.rpc('get_payment', fields), null)
    assert.equal(await gateway.rpc('get_invoice', fields), null)
    await assert.rejects(gateway.rpc('new_invoice', { ...fields, currency: 'Fib' }), /FIBER_RPC_NEW_INVOICE/)
    await assert.rejects(gateway.rpc('send_payment', fields), /FIBER_RPC_SEND_PAYMENT/)
    await assert.rejects(gateway.rpc('settle_invoice', fields), /FIBER_RPC_SETTLE_INVOICE/)
    const target = `${url}/decision/${request.hash}`
    assert.equal((await fetch(target)).status, 403)
    const response = await fetch(target, { headers: { authorization: `Bearer ${token}` } })
    assert.deepEqual(await response.json(), { status: 'pending' })
    assert.equal((await fetch(`${origin}/pair`, {
      method: 'POST', headers: { origin: url, 'content-type': 'application/json', 'x-quorate-wallet': 'v1' },
      body: JSON.stringify({ code: config.pairingCode, device: device().spki }),
    })).status, 403)
    assert.equal(state.calls, 0)
  } finally {
    await signer.stop()
  }
})
