import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { display } from '@quorate/domain'
import { priceSchedule, reducedTotal, regularTotal, validReduction } from '../../lib/price.ts'
import type { Slot } from '../../lib/testnet.ts'
import { check, hash, record, testnetChain } from '../fiber/rpc.ts'

export type WalletRequest = {
  actor: string
  game: string
  slot: Slot
  limit: string
  amount: string
  hash: string
  invoice: string
  payee: string
  late: boolean
  until: number
}

export const digest = (text: string) => createHash('sha256').update(text).digest('hex')
export const match = (a: string, b: string) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))

const mac = (origin: string, token: string, payload: string) =>
  createHmac('sha256', token).update(JSON.stringify(['quorate.wallet.v1', origin, testnetChain, payload])).digest('base64url')

export function isPublicOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.origin !== value || url.port === '0') return false
  return url.hostname.startsWith('[') || (url.hostname.length <= 253 &&
    url.hostname.split('.').every(label => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
}

function checkedOrigin(value: unknown) {
  if (isPublicOrigin(value)) return value
  check(typeof value === 'string' && URL.canParse(value), 'SIGNER_ORIGIN')
  const url = new URL(value)
  check(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && url.pathname === '/' &&
    !url.username && !url.password && !url.search && !url.hash, 'SIGNER_ORIGIN')
  return url.origin
}

export function walletLink(origin: string, token: string, request: WalletRequest) {
  const host = checkedOrigin(origin)
  check(/^[0-9a-f]{64}$/.test(token), 'SIGNER_CONFIG')
  const { venue, startsAt, deadline, total, inventory } = request.slot
  const slot: Slot = { venue, startsAt, deadline, total }
  if (inventory) {
    const { mode, resource, timeZone, endsAt, practice } = inventory
    slot.inventory = { mode, resource, timeZone, endsAt, practice }
  }
  if (request.slot.reduction) {
    const { revision, previous, prior, effectiveAt } = request.slot.reduction
    slot.reduction = { revision, previous, prior, effectiveAt }
  }
  const payload = Buffer.from(JSON.stringify({ ...request, slot })).toString('base64url')
  return `${host}/#${payload}.${mac(host, token, payload)}`
}

export function unpack(origin: string, token: string, value: unknown, payee: string, expectedActor = 'P10') {
  check(typeof value === 'string' && value.length < 50000, 'SIGNER_LINK')
  const [payload, tag, extra] = value.split('.')
  check(payload && tag && extra === undefined && match(mac(origin, token, payload), tag), 'SIGNER_LINK')
  const raw = record(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')))
  const slot = record(raw.slot)
  const { venue, startsAt, deadline, total } = slot
  const { game, actor, amount, limit, late, invoice, until } = raw
  check(typeof venue === 'string' && venue.trim().length >= 2 && venue.length <= 80 &&
    !/[\p{Cc}\p{Cf}]/u.test(venue) && (total === regularTotal || total === reducedTotal), 'SIGNER_SLOT')
  check(typeof deadline === 'string' && typeof startsAt === 'string' && Date.parse(deadline) < Date.parse(startsAt)
    && new Date(deadline).toISOString() === deadline && new Date(startsAt).toISOString() === startsAt, 'SIGNER_SLOT')
  check(actor === expectedActor && /^P(0[1-9]|10)$/.test(expectedActor) && typeof game === 'string' && /^[0-9a-f]{48}$/.test(game) &&
    raw.payee === payee && typeof late === 'boolean' && typeof until === 'number' && Number.isSafeInteger(until), 'SIGNER_BINDING')
  const rates = priceSchedule(total)
  const cap = rates.find(rate => display(rate.share) === limit)?.share
  const steps = rates.map(({ share }, i) => late ? share : share - (rates[i - 1]?.share ?? 0n))
  const principal = steps.find(n => display(n) === amount)
  check(typeof limit === 'string' && typeof amount === 'string' && cap && principal && principal <= cap, 'SIGNER_AMOUNT')
  check(typeof invoice === 'string' && invoice.startsWith(`fibt${principal}1`) && invoice.length < 32768, 'SIGNER_INVOICE')
  const request: WalletRequest = {
    actor, game, slot: { venue, startsAt, deadline, total }, limit, amount, hash: hash(raw.hash), invoice, payee, late, until,
  }
  if (slot.inventory !== undefined) {
    const { mode, resource, timeZone, endsAt, practice } = record(slot.inventory)
    check(mode === 'operator' && typeof practice === 'boolean' && typeof resource === 'string' &&
      /^[a-z0-9][a-z0-9 ._:/-]{0,79}$/i.test(resource) && typeof timeZone === 'string' &&
      typeof endsAt === 'string' && Date.parse(endsAt) > Date.parse(startsAt) &&
      new Date(endsAt).toISOString() === endsAt, 'SIGNER_INVENTORY')
    new Intl.DateTimeFormat('en-GB', { timeZone })
    request.slot.inventory = { mode, resource, timeZone, endsAt, practice }
  }
  if (total === reducedTotal) {
    const { previous, revision, prior, effectiveAt } = record(slot.reduction)
    check(typeof previous === 'string' && typeof revision === 'string' && typeof prior === 'string' &&
      typeof effectiveAt === 'string', 'SIGNER_SLOT')
    request.slot.reduction = { previous, revision, prior, effectiveAt }
    check(validReduction(request.slot, Date.now()), 'SIGNER_SLOT')
  } else check(slot.reduction === undefined, 'SIGNER_SLOT')
  const cutoff = Math.min(until, Date.parse(late ? startsAt : deadline))
  const transfer = { from: actor, to: 'V', amount: principal, hash: request.hash }
  return { request, transfer, cap, cutoff }
}

export type Approval = ReturnType<typeof unpack>
