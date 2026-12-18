import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { identities, login, players, readProfile } from '../../apps/web/server/payments/config.ts'
import { buildProfile, provision } from './independent.mjs'
import { checkGrant } from './independent-sponsor.mjs'
import { create, json, secret } from './files.mjs'

const key = () => createECDH('secp256k1').generateKeys('hex', 'compressed')

test('only ten individually pinned phone identities can publish a fresh venue profile', t => {
  const root = realpathSync(mkdtempSync(`${tmpdir()}/quorate-independent-`))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = `${root}/wallets`
  const state = `${root}/state`
  mkdirSync(directory)
  mkdirSync(state)
  const nodes = Object.fromEntries(identities.map((actor, i) => [actor, { key: key(), url: `http://127.0.0.1:${18000 + 2 * i}` }]))
  const source = { database: 'postgres:///test', chain: testnetChain, nodes }
  const origin = 'https://wallet.usequorate.xyz'
  assert.throws(() => provision(source, 'https://www.usequorate.xyz', directory, state))
  provision(source, origin, directory, state)
  assert.throws(() => provision(source, origin, directory, state))
  const settings = json(`${state}/settings.json`)
  assert.equal(new Set(settings.wallets.map(w => w.code)).size, 10)
  const seats = players.map(actor => {
    const config = json(`${directory}/${actor}.json`)
    return { config, node: { key: key(), token: config.token, url: `http://127.0.0.1:${config.gatewayPort}` },
      funding: { args: `0x${secret(20)}` }, channel: `0x${secret(32)}` }
  })
  const build = inputs => buildProfile(source, settings, inputs, 'https://desk.example:8743')
  const p = readProfile(create(`${root}/independent.json`, build(seats)))
  assert(p.independent && p.pool && p.device && p.operatorDesk)
  assert(login(p, settings.grants.V) && login(p, settings.grants.P01))
  assert(!login(p, settings.grants.P10))
  assert.throws(() => build(seats.slice(1)))
  assert.throws(() => build(seats.toReversed()))
  for (const part of ['node', 'funding', 'channel']) {
    const other = structuredClone(seats)
    other[5][part] = other[0][part]
    assert.throws(() => build(other))
  }
  seats[2].node.key = source.nodes.P03.key
  assert.throws(() => build(seats))
})

test('the sponsor checks all ten fixed grants, venue cells, input, change and fee before submitting', () => {
  const ckb = 100_000_000n
  const lock = id => ({ eq: other => other === id })
  const dest = players.map((actor) => ({ capacity: 400n * ckb, lock: lock(actor) }))
  const venue = players.map(() => ({ capacity: 225n * ckb, lock: lock('V') }))
  const outputs = [...dest, ...venue, { capacity: 3750n * ckb - 3000n, lock: lock('V') }]
  const tx = { inputs: [{ previousOutput: { txHash: 'source', index: 0 } }], outputs, outputsData: outputs.map(() => '0x') }
  const cell = { out_point: { tx_hash: 'source', index: '0x0' }, output: { capacity: 10000n * ckb } }
  const verify = () => checkGrant(tx, cell, 'V', players)
  verify()
  outputs[4].lock = lock('P02')
  assert.throws(verify)
  outputs[4].lock = lock('P05')
  outputs[7].capacity -= 1n
  assert.throws(verify)
  outputs[7].capacity += 1n
  outputs.at(-1).capacity -= 100000n
  assert.throws(verify)
})
