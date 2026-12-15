import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { testnetChain } from '../apps/web/server/fiber/index.ts'
import { authorise, type Context, type Manifest, signedBytes } from '../apps/web/server/maintenance/authority.ts'
import { digest, players } from '../apps/web/server/payments/config.ts'
import { profile } from './wallet-fixture.ts'

test('unsigned revisions, wrong network, unrelated keys, personal accounts and excess budgets are rejected', () => {
  const p = profile()
  for (const node of Object.values(p.nodes)) node.key = `02${node.key}`
  p.inventory = { mode: 'operator', resource: 'Demo', timeZone: 'UTC', practice: true, endsAt: p.slot.startsAt }
  const keys = generateKeyPairSync('ed25519')
  const manifest: Manifest = {
    version: 1, revision: 1, purpose: 'isolated-team-test', pool: p.pool, venue: p.nodes.V.key,
    resource: 'Demo', chain: testnetChain, currency: 'Fibt', asset: 'native-ckb', scenarios: ['A'],
    channels: players.map(actor => ({
      actor, key: p.nodes[actor].key, channel: `0x${digest(actor)}`, outpoint: `0x${digest(actor)}00000000`,
      outbound: '18000000000', reverse: '1800000000',
    })),
    validFrom: 1, validUntil: 300, canary: digest('canary'), dailyCount: 100,
    dailyPrincipal: '720000000000', independent: null, enabled: true,
  }
  const signed = (m: Manifest) => ({
    p, operator: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    grant: { manifest: m, signature: sign(null,Buffer.from(signedBytes(m)),keys.privateKey).toString('base64') },
    clock: () => 100,
  }) as Context
  assert.equal(authorise(signed(manifest)).pool,p.pool)
  for (const bad of [
    { ...manifest, chain: 'unapproved' }, { ...manifest, validUntil: 100 }, { ...manifest, validFrom: 101 },
    { ...manifest, dailyCount: 101 }, { ...manifest, dailyPrincipal: '720000000001' },
    { ...manifest, channels: manifest.channels.slice(1) },
    { ...manifest, channels: manifest.channels.map(c => ({ ...c, key: p.nodes.P01.key })) },
  ]) assert.throws(() => authorise(signed(bad)))
  const altered = signed(structuredClone(manifest))
  altered.grant.manifest.revision++
  assert.throws(() => authorise(altered))
  p.phoneOrigin = 'https://phone.invalid'
  assert.throws(() => authorise(signed(manifest)))
  p.phoneOrigin = undefined
  p.standing = { actor: 'P02', origin: 'https://standing.invalid' }
  assert.throws(() => authorise(signed(manifest)))
})
