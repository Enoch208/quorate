import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import type { Slot } from '../../lib/testnet.ts'
import { type Profile, requiresSignature } from './config.ts'
import type { Engine, Leg } from './engine.ts'
import type { Enrollment } from './standing-log.ts'
import type { Inventory } from './inventory.ts'
import type { Observation, Transfer } from './port.ts'

export type Attempt = {
  leg: string
  hash: string
  secret: string
  signed: string
  sent?: boolean
  unobserved?: true
  approval?: { until: number; status: 'pending' | 'approved' | 'refused' | 'expired' }
  stage: 'planned' | 'invoice' | 'prepared' | 'sent' | 'settle' | 'cancel' | 'done'
  address?: string
  evidence?: Observation
  checked?: number
  verified?: number
  issue?: string
  failure?: string
  next: number
}
export type RecordGame = {
  judgeSession?: string
  guideFailure?: { message: string; retryAt: number }
  standing?: Enrollment
  priceSeal?: string
  inventory?: Inventory
  id: string
  pool: string
  slot: Slot
  owner: string
  version: number
  reference: string | null
  engine: Engine
  attempts: Attempt[]
  lease?: { token: string; until: number }
}

export const encode = (v: unknown) =>
  JSON.stringify(v, (_, val) => (typeof val === 'bigint' ? { atomic: String(val) } : val))
export const decode = (s: string): RecordGame =>
  JSON.parse(s, (_, val) =>
    val && typeof val === 'object' && typeof val.atomic === 'string' ? BigInt(val.atomic) : val,
  )

function seal(key: Buffer, context: string, value: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(context))
  return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString('base64')
}

export function decrypt(key: Buffer, context: string, value: string) {
  const box = Buffer.from(value, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key, box.subarray(0, 12))
  cipher.setAAD(Buffer.from(context))
  cipher.setAuthTag(box.subarray(-16))
  return Buffer.concat([cipher.update(box.subarray(12, -16)), cipher.final()]).toString()
}

export const wrapInvoice = (key: Buffer, hash: string, address: string) => seal(key, `invoice/${hash}`, address)
export const latest = (g: RecordGame, leg: Leg) => g.attempts.findLast(a => a.leg === leg.id)
export function transfer(leg: Leg, a: Attempt): Transfer {
  const [from, to] = leg.kind === 'hold' ? [leg.player, 'V'] : ['V', leg.player]
  return { from, to, amount: leg.amount, hash: a.hash }
}
function authorise(p: Profile, game: RecordGame, leg: Leg, hash: string) {
  const terms = [game.pool, game.id, game.slot, leg.player, leg.id, leg.kind, leg.amount, hash, 0]
  return createHmac('sha256', p.key)
    .update(`approval/${encode(terms)}`)
    .digest('hex')
}

export function grant(p: Profile, game: RecordGame, leg: Leg) {
  const raw = randomBytes(32)
  const hash = `0x${createHash('sha256').update(raw).digest('hex')}`
  const secret = seal(p.key, `secret/${hash}`, `0x${raw.toString('hex')}`)
  game.attempts.push({
    leg: leg.id,
    hash,
    secret,
    signed: authorise(p, game, leg, hash),
    stage: 'planned',
    approval: requiresSignature(p, leg.player) && leg.kind === 'hold'
      ? { status: 'pending', until: Date.parse(game.engine.batch?.late ? game.slot.startsAt : game.slot.deadline) }
      : undefined,
    next: 0,
  })
}

export function check(p: Profile, g: RecordGame, l: Leg, a: Attempt) {
  const interactive = requiresSignature(p, l.player)
  if ((p.independent && !interactive) || p.pool !== g.pool || Boolean(a.approval) !== (interactive && l.kind === 'hold') ||
    a.signed !== authorise(p, g, l, a.hash)) {
    throw new Error('Payment approval mismatch.')
  }
}
