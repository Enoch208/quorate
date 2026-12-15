import { display, football } from '@quorate/domain'
import { amount } from './games.ts'

export type WeeklyTerms = {
  mode: 'remind' | 'ask' | 'auto'
  first: string
  from: string
  to: string
  limit: string
  monthly: string
}

export type WeeklyCommand = {
  action: 'weekly'
  operation: 'save' | 'pause' | 'resume' | 'skip' | 'restore' | 'revoke'
  version: number
  data: { context: string | null; terms?: WeeklyTerms; date?: string; approval?: MandateApproval }
}

export type MandateAgent = {
  actor: string
  wallet: string
  pool: string
  chainHash: string
  origin: string
  approvalKey?: string
}

export type MandateApproval = { code: string; challenge: string; signature: string }

export type MandateReceipt = {
  operation: WeeklyCommand['operation']
  challenge: string
  signature: string
  digest: string
}

export type WeeklySource = {
  id: string
  venue: string
  resource: string
  timeZone: string
  practice: boolean
  captain: string
  payee: string
}

export type WeeklyRule = WeeklySource & WeeklyTerms & {
  version: number
  status: 'active' | 'paused' | 'revoked'
  skipped: string[]
  recordedAt: string
  mandate?: MandateReceipt
}

export type WeeklyMatch = {
  id: string
  startsAt: string
  deadline: string
  status: string
  joined: boolean
  available: boolean
  paid: string
  released: string
  reserved: string
}
export type WeeklyOccurrence = {
  date: string
  matches: WeeklyMatch[]
  skipped: boolean
  past: boolean
}

export type WeeklyDecision = { game: string; date: string; at: string; reason: string }
export type WeeklyStatement = {
  versions: WeeklyRule[]
  decisions: WeeklyDecision[]
  occurrences: {
    game: string; date: string; version: number; limit: string; held: string; paid: string
    released: string; outstanding: string; owed: string; received: string
  }[]
}

export type WeeklyView = {
  context: string | null
  version: number
  inviteOnly?: true
  agent?: MandateAgent
  challenge?: string
  statement?: WeeklyStatement
  decisions?: WeeklyDecision[]
  otherInvite?: true
  joinVersion?: number
  source?: WeeklySource
  defaults?: WeeklyTerms
  rule?: WeeklyRule
  expired?: boolean
  weeks: WeeklyOccurrence[]
  months: { month: string; paid: string; reserved: string; remaining: string }[]
  block?: string
  ceiling?: string
}

export const limits = football.map(rate => display(rate.share))
export const money = (text: string) => /^\d{1,4}(?:\.\d{1,2})?$/.test(text) ? amount(text) : 0n

export function dates(first: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(first)) return []
  const at = Date.parse(`${first}T12:00:00Z`)
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== first) return []
  return Array.from({ length: 6 }, (_, i) => new Date(at + 7 * i * 86_400_000).toISOString().slice(0, 10))
}

export function validateTerms(terms: WeeklyTerms) {
  if (!['ask', 'remind', 'auto'].includes(terms.mode)) return 'Choose how to join each week.'
  if (!dates(terms.first).length) return 'Choose a valid first date.'
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/
  if (!time.test(terms.from) || !time.test(terms.to) || terms.from > terms.to)
    return 'Choose a kick-off window within one day.'
  if (!limits.includes(terms.limit)) return 'Choose one of the listed per-game limits.'
  if (money(terms.monthly) < money(terms.limit)) return 'Your monthly budget must cover at least one game. Use up to two decimal places.'
}

export function maximum(terms: WeeklyTerms, skipped: string[] = []) {
  const byMonth = new Map<string, bigint>()
  const budget = money(terms.monthly)
  for (const date of dates(terms.first)) {
    if (skipped.includes(date)) continue
    const month = date.slice(0, 7)
    const amount = (byMonth.get(month) ?? 0n) + money(terms.limit)
    byMonth.set(month, amount > budget ? budget : amount)
  }
  return display([...byMonth.values()].reduce((sum, cost) => sum + cost, 0n))
}

export function dateLabel(date: string, timeZone: string) {
  const at = new Date(`${date}T12:00:00Z`)
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }).format(at)
  const offset = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' })
    .formatToParts(at).find(part => part.type === 'timeZoneName')?.value
  return `${day} · ${offset}`
}
