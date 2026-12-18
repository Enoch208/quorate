import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { deviceJournal, registered } from '../../apps/web/server/device/records.ts'
import { players } from '../../apps/web/server/payments/config.ts'
import { testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { create, json } from './files.mjs'

const ckb = 100_000_000n
const amount = 400n * ckb
const contribution = 225n * ckb
const journal = actor => `/state/grant-${actor}.json`

export function checkGrant(tx, cell, from, destinations) {
  assert(tx.inputs.length === 1 && tx.outputs.length === destinations.length * 2 + 1)
  assert(tx.inputs[0].previousOutput.txHash === cell.out_point.tx_hash &&
    BigInt(tx.inputs[0].previousOutput.index) === BigInt(cell.out_point.index))
  let cost = BigInt(cell.output.capacity)
  for (const [index, output] of tx.outputs.entries()) {
    assert(!output.type && tx.outputsData[index] === '0x')
    const player = destinations[index]
    assert(output.lock.eq(player || from))
    if (player) assert(output.capacity === amount)
    else if (index === destinations.length * 2) assert(output.capacity > 1500n * ckb)
    else assert(output.capacity === contribution)
    cost -= output.capacity
  }
  assert(cost > 0n && cost < 100000n)
}

// Never select a second input or submit again on a lost reply. All members of
// a batch share a transaction. An interrupted journal write requires review.
export async function sponsor(waiting) {
  assert(process.env.QUORATE_ENABLE_TESTNET === '1' && process.env.Q === '/pilot')
  const targets = waiting.filter(actor => players.includes(actor) && !existsSync(journal(actor)))
  if (!targets.length) return
  const { ccc, openLocalSigner, check, rpc, url, p } = await import('/pilot/operations/venue-signer.mjs')
  assert(await rpc('get_block_hash', ['0x0']) === testnetChain)
  const sent = players.filter(actor => existsSync(journal(actor))).map(actor => json(journal(actor)))
  const owners = new Set(sent.map(item => item.owner))
  const locks = new Set(sent.map(item => item.args))
  for (const { hash, batch } of sent) {
    assert(batch.every(actor => players.includes(actor) && json(journal(actor)).hash === hash))
  }
  for (const hash of new Set(sent.map(item => item.hash))) {
    if ((await rpc('get_transaction', [hash]))?.tx_status.status !== 'committed') return
  }

  const venue = await check('V')
  const tip = BigInt((await rpc('get_tip_header')).number)
  const needed = 1501n * ckb + (amount + contribution) * BigInt(targets.length)
  const cell = venue.cells.find(c => BigInt(c.output.capacity) > needed && tip >= BigInt(c.block_number) + 2n)
  if (!cell) return
  const destinations = []
  for (const actor of targets) {
    const entry = deviceJournal(`/wallets/${actor}.json`)
    try {
      const { player, funding, nodes } = registered(entry)
      assert(entry.config.actor === actor && nodes.V.key === p.nodes.V.key)
      assert(!Object.values(p.nodes).some(node => player.key === node.key))
      assert(!owners.has(player.key) && !locks.has(funding.args))
      await player.verify()
      assert(funding.code_hash === venue.script.code_hash && funding.hash_type === venue.script.hash_type &&
        /^0x[a-f0-9]{40}$/.test(funding.args) && funding.args !== venue.script.args)
      const cells = await rpc('get_cells', [{ script: funding, script_type: 'lock', script_search_mode: 'exact' }, 'desc', '0x1'])
      assert(cells.objects.length === 0)
      owners.add(player.key)
      locks.add(funding.args)
      const lock = ccc.Script.from({ codeHash: funding.code_hash, hashType: funding.hash_type, args: funding.args })
      destinations.push({ actor, owner: player.key, lock })
    } finally { entry.db.close() }
  }
  const client = new ccc.ClientPublicTestnet({ url, fallbacks: [] })
  assert(client.addressPrefix === 'ckt')
  const signer = openLocalSigner(client)
  const address = await signer.getRecommendedAddressObj()
  assert(address.toString() === venue.address)
  const tx = ccc.Transaction.from({
    inputs: [{ previousOutput: { txHash: cell.out_point.tx_hash, index: cell.out_point.index } }],
    outputs: [
      ...destinations.map(({ lock }) => ({ lock, capacity: amount })),
      // Separate venue cells permit concurrent channel contributions.
      ...destinations.map(() => ({ lock: address.script, capacity: contribution })),
    ],
  })
  await tx.completeInputsByCapacity(signer)
  await tx.completeFeeBy(signer, 1500n)
  const signed = await signer.signTransaction(tx)
  checkGrant(signed, cell, address.script, destinations.map(d => d.lock))
  const hash = signed.hash()
  for (const { actor, owner, lock } of destinations) {
    create(journal(actor), { owner, args: lock.args, hash, batch: targets })
  }
  assert(await client.sendTransaction(signed, undefined, { maxFeeRate: 2500n }) === hash)
}

export function grantMatches(actor, path) {
  if (!existsSync(journal(actor))) return false
  const grant = json(journal(actor))
  const entry = deviceJournal(path)
  try {
    const { player, funding } = registered(entry)
    return grant.owner === player.key && grant.args === funding.args && grant.batch.includes(actor)
  } finally { entry.db.close() }
}
