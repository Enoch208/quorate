import { createPublicKey, verify } from 'node:crypto'
import { pitch, unit } from '@quorate/domain'
import { type createFiber, testnetChain } from '../fiber/index.ts'
import { digest, players, type Profile } from '../payments/config.ts'
import { probeKey } from '../payments/probe.ts'
import type { DB } from '../payments/store.ts'

export type Scenario = 'A' | 'A0' | 'B' | 'C'
export type Channel = {
  actor: string; key: string; channel: string; outpoint: string; outbound: string; reverse: string
}
export type Manifest = {
  spare?: 'F30-hold-v1'
  rehearsal?: 'F26-F30-v1'
  abandon?: 'F28-v1'
  version: 1
  revision: number
  purpose: 'isolated-team-test'
  chain: string
  asset: 'native-ckb'
  currency: 'Fibt'
  pool: string
  resource: string
  venue: string
  channels: Channel[]
  independent: 'P10' | null
  scenarios: Scenario[]
  canary: string
  validFrom: number
  validUntil: number
  dailyCount: number
  dailyPrincipal: string
  enabled: true
}

export type Context = {
  abandon?: true
  p: Profile
  db: DB
  port: ReturnType<typeof createFiber>
  operator: string
  grant: { manifest: Manifest; signature: string }
  clock?: () => number
}

export class Refusal extends Error {}
export function requireSafe(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Refusal(code)
}

export const now = (ctx: Context) => ctx.clock?.() ?? Date.now()
export const signedBytes = (manifest: Manifest) => `quorate-maintenance-v1\n${JSON.stringify(manifest)}`
export const revisionKey = (ctx: Context) => digest(signedBytes(ctx.grant.manifest))
export const fingerprint = (ctx: Context) => digest(ctx.operator.trim())
const quantity = (v: unknown) => typeof v === 'string' && /^[1-9]\d{0,17}$/.test(v)
const key = (v: string) => /^0[23][a-f0-9]{64}$/.test(v)

export function authorise(ctx: Context) {
  const { p, grant: { manifest: m, signature } } = ctx
  const operator = createPublicKey(ctx.operator)
  requireSafe(operator.asymmetricKeyType === 'ed25519' && typeof signature === 'string' &&
    verify(null, Buffer.from(signedBytes(m)), operator, Buffer.from(signature, 'base64')), 'UNSIGNED_MANIFEST')
  requireSafe(m.version === 1 && m.enabled === true && m.purpose === 'isolated-team-test' &&
    m.chain === testnetChain && m.currency === 'Fibt' && m.asset === 'native-ckb' && m.pool === p.pool &&
    m.resource === p.inventory?.resource && p.inventory?.practice && !p.operatorDesk && !p.device && !p.phoneOrigin &&
    !p.standing && !p.slot?.exactEight && !p.nodes.P11 && m.venue === p.nodes.V.key && key(m.venue) &&
    /^[a-f0-9]{64}$/.test(m.canary) && Number.isSafeInteger(m.revision) && m.revision > 0 &&
    Number.isSafeInteger(m.validFrom) && Number.isSafeInteger(m.validUntil) &&
    now(ctx) >= m.validFrom && now(ctx) < m.validUntil, 'INACTIVE_GRANT')
  requireSafe(Number.isInteger(m.dailyCount) && m.dailyCount > 0 && m.dailyCount <= 100 &&
    quantity(m.dailyPrincipal) && BigInt(m.dailyPrincipal) <= 100n * pitch, 'INVALID_BUDGET')
  if (m.spare !== undefined) requireSafe(m.spare === 'F30-hold-v1' && !ctx.clock && m.independent === null &&
    !m.rehearsal && !p.practiceDigest && !p.walletOrigin && m.scenarios.length === 1 && m.scenarios[0] === 'A',
  'INVALID_SPARE_GRANT')
  if (m.rehearsal !== undefined) requireSafe(m.rehearsal === 'F26-F30-v1' && m.independent === null &&
    !p.practiceDigest && !p.walletOrigin && m.scenarios.length === 3 &&
    ['A','A0','B'].every(s => m.scenarios.includes(s as Scenario)), 'INVALID_REHEARSAL')
  if (m.abandon !== undefined || ctx.abandon) requireSafe(m.abandon === 'F28-v1' &&
    !m.rehearsal && !ctx.clock && m.independent === null && !p.practiceDigest && !p.walletOrigin &&
    m.scenarios.length === 1 && m.scenarios[0] === 'A', 'INVALID_ABANDONMENT_GRANT')
  requireSafe(m.independent === (p.walletOrigin ? 'P10' : null) &&
    Array.isArray(m.scenarios) && m.scenarios.length && m.scenarios.every(s =>
      m.independent ? s === 'A' : ['A', 'A0', 'B', 'C'].includes(s)), 'INVALID_SCENARIO')
  const roster = players.filter(actor => actor !== m.independent)
  requireSafe(Array.isArray(m.channels) && m.channels.length === roster.length &&
    m.channels.every((c, i) => c.actor === roster[i] && c.key === p.nodes[c.actor]?.key && key(c.key) &&
      /^0x[0-9a-f]{64}$/.test(c.channel) && /^0x[0-9a-f]{72}$/.test(c.outpoint) &&
      quantity(c.outbound) && quantity(c.reverse)), 'INVALID_CHANNEL')
  requireSafe(new Set([m.venue, ...players.map(a => p.nodes[a]?.key)]).size === 11 &&
    new Set(m.channels.map(c => c.outpoint)).size === roster.length &&
    new Set(m.channels.map(c => c.channel)).size === roster.length, 'DUPLICATE_IDENTITY')
  return m
}

export async function checkChannel(ctx: Context, c: Channel, delta: bigint, locked = false) {
  const { sender: a, receiver: b, channelId, outpoint } = await ctx.port.snapshot(c.actor, 'V')
  requireSafe(channelId === c.channel && c.outpoint === outpoint, 'CHANNEL_CHANGED')
  if (!locked) requireSafe(!a.received && !b.received && !a.offered && !b.offered &&
    a.local === b.remote && b.local === a.remote && a.local === BigInt(c.outbound) - delta &&
    b.local === BigInt(c.reverse) + delta, 'BALANCE_MISMATCH')
}

export async function canary(ctx: Context) {
  const m = authorise(ctx)
  const [probe] = await ctx.db`SELECT data FROM q_probes WHERE pool=${probeKey(ctx.p)} AND passed`
  requireSafe(probe && digest(probe.data) === m.canary, 'CANARY_REQUIRED')
  const last = JSON.parse(probe.data).snapshots.at(-1)
  requireSafe(last?.channelId === m.channels[0].channel && last.outpoint === m.channels[0].outpoint, 'CANARY_CHANGED')
}

export async function preflight(ctx: Context) {
  const m = authorise(ctx)
  await canary(ctx)
  for (const c of m.channels) {
    requireSafe(BigInt(c.outbound) >= 36n * unit && BigInt(c.reverse) >= 18n * unit, 'INSUFFICIENT_CAPACITY')
    await checkChannel(ctx, c, 0n)
    await ctx.port.ready(c.actor, 'V', 36n * unit)
    await ctx.port.ready('V', c.actor, 18n * unit)
  }
  return m
}
