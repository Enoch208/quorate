import { display, pitch } from '@quorate/domain'
import {
  dates, limits, money, type WeeklyMatch, type WeeklyRule, type WeeklySource, type WeeklyTerms, type WeeklyView,
} from '../../lib/weekly.ts'
import type { Profile } from './config.ts'
import { projection } from './engine.ts'
import { latest, type RecordGame } from './journal.ts'

function wall(instant: string | number, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
  }).format(new Date(instant)).split(' ')
}

export const localDay = (instant: string | number, zone: string) => wall(instant, zone)[0]

export function sourceOf(g: RecordGame, p: Profile): WeeklySource {
  const inventory = g.slot.inventory
  return {
    id: g.id, venue: g.slot.venue, captain: g.owner, payee: p.nodes.V.key,
    resource: inventory?.resource ?? '', timeZone: inventory?.timeZone ?? 'Europe/London',
    practice: inventory?.practice ?? true,
  }
}

export function defaults(g: RecordGame, timeZone: string, now: number): WeeklyTerms {
  const [day, at] = wall(g.slot.startsAt, timeZone)
  const today = localDay(now, timeZone)
  const dayDiff = (Date.parse(today) - Date.parse(day)) / 86_400_000
  const shift = Math.max(0, Math.ceil(dayDiff / 7)) * 7
  const first = new Date(Date.parse(day) + shift * 86_400_000).toISOString().slice(0, 10)
  const hour = Number(at.slice(0, 2))
  const pad = (h: number) => String(h).padStart(2, '0')
  const from = `${pad(Math.max(0, hour - 1))}:00`
  const to = `${pad(Math.min(23, hour + 1))}:59`
  return { mode: 'remind', limit: limits[0], first, from, to, monthly: display(4n * money(limits.at(-1) ?? '0')) }
}

export function match(rule: WeeklyRule, g: RecordGame) {
  if (g.slot.exactEight || g.slot.total !== display(pitch)) return null
  const [day, time] = wall(g.slot.startsAt, rule.timeZone)
  const inventory = g.slot.inventory
  if (rule.captain !== g.owner || rule.venue !== g.slot.venue || rule.practice !== (inventory?.practice ?? true) ||
    rule.timeZone !== (inventory?.timeZone ?? 'Europe/London') ||
    ((!rule.practice || rule.mode === 'auto') && rule.resource !== inventory?.resource) ||
    time < rule.from || time > rule.to || !dates(rule.first).includes(day)) return null
  return day
}

export function interval(g: RecordGame) {
  const start = Date.parse(g.slot.startsAt)
  const end = g.slot.inventory ? Date.parse(g.slot.inventory.endsAt) : start + 3_600_000
  return { start, end }
}

export function exposure(g: RecordGame, actor: string) {
  let paid = 0n
  let reserved = 0n
  for (const leg of g.engine.legs) {
    if (leg.player !== actor || leg.kind !== 'hold') continue
    const fee = latest(g, leg)?.evidence?.fee ?? 0n
    if (leg.status === 'paid') paid += leg.amount + fee
    else if (leg.status !== 'released') reserved += leg.amount + fee
  }
  const player = g.engine.players.find(item => item.id === actor)
  if (player?.active && !player.holds.length) reserved += player.limit
  const joined = Boolean(player?.active || player?.basis || reserved)
  return { paid, reserved, joined }
}

export function mixedOverlap(g: RecordGame, games: RecordGame[], actor: string) {
  const mixed = (item: RecordGame) => item.engine.combine && !item.engine.combine.declined
  const slot = interval(g)
  return games.some(other => {
    if (other.id === g.id || !(mixed(g) || mixed(other) || other.standing || g.standing)) return false
    const { start, end } = interval(other)
    return start < slot.end && end > slot.start && exposure(other, actor).joined
  })
}

function ledger(rule: WeeklyRule, games: RecordGame[], actor: string) {
  return games.map(g => ({
    g, month: localDay(g.slot.startsAt, rule.timeZone).slice(0, 7),
    date: match(rule, g), ...exposure(g, actor), ...interval(g),
  }))
}

type Entries = ReturnType<typeof ledger>

function balances(rule: WeeklyRule, entries: Entries, month: string) {
  const inMonth = entries.filter(e => e.month === month)
  const paid = inMonth.reduce((sum, e) => sum + e.paid, 0n)
  const reserved = inMonth.reduce((sum, e) => sum + e.reserved, 0n)
  const left = money(rule.monthly) - paid - reserved
  return { month, paid: display(paid), reserved: display(reserved), remaining: display(left > 0n ? left : 0n) }
}

function evaluate(rule: WeeklyRule, g: RecordGame, entries: Entries): Pick<WeeklyView, 'block' | 'ceiling'> {
  if (rule.status === 'revoked') return {}
  const date = match(rule, g)
  if (!date) return {}
  if (rule.status === 'paused') return { block: 'Your weekly schedule is paused. Resume it to join this game.' }
  if (rule.skipped.includes(date)) return { block: 'You skipped this week. Restore it to join this game.' }
  if (g.engine.state === 'booked') return { block: 'Your weekly schedule excludes late entry.' }
  const { start, end } = interval(g)
  for (const item of entries) {
    if (item.g.id === g.id) continue
    if (item.joined && item.start < end && item.end > start) return { block: 'This game overlaps another commitment.' }
    if (item.date === date && (item.joined || item.paid)) return { block: 'You already used this week’s place.' }
  }
  const balance = money(balances(rule, entries, date.slice(0, 7)).remaining)
  const ceiling = limits.findLast(limit => money(limit) <= balance && money(limit) <= money(rule.limit))
  return ceiling ? { ceiling } : { block: 'Your monthly budget cannot cover this game.' }
}

export function checkLimit(rule: WeeklyRule, g: RecordGame, games: RecordGame[], actor: string, limit?: string) {
  const result = evaluate(rule, g, ledger(rule, games, actor))
  if (result.block) return result.block
  if (result.ceiling && (!limit || !limits.includes(limit) || money(limit) > money(result.ceiling)))
    return `Your weekly schedule allows up to ${result.ceiling} test CKB for this game.`
}

export function preview(rule: WeeklyRule, games: RecordGame[], actor: string, context: string | null, now: number) {
  const entries = ledger(rule, games, actor)
  const day = localDay(now, rule.timeZone)
  const datesList = dates(rule.first)
  const months = [...new Set(datesList.map(date => date.slice(0, 7)))].map(month => balances(rule, entries, month))
  const weeks = datesList.map(date => {
    const matches: WeeklyMatch[] = entries.filter(row => row.date === date).map(({ g, joined, paid, reserved }) => {
      const { startsAt, deadline } = g.slot
      const { block, ceiling } = evaluate(rule, g, entries)
      const person = projection(g.engine, actor)
      const closed = g.engine.state !== 'open' || Date.parse(deadline) <= now
      const available = person.canJoin && !closed && !block && (!g.inventory || g.inventory.status === 'leased')
      const status = joined || person.status !== 'Not joined' ? person.status :
        closed ? 'Joining closed' : block ?? (g.inventory?.status === 'pending' ? 'Waiting for the venue' :
          `${rule.mode === 'ask' ? 'Review your place' : rule.mode === 'auto' ? 'Auto-join scheduled' : 'Game reminder'} · Up to ${ceiling} test CKB`)
      return {
        id: g.id, startsAt, deadline, joined, status, available,
        paid: display(paid), released: display(person.released), reserved: display(reserved),
      }
    }).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    return { date, matches, past: date < day, skipped: rule.skipped.includes(date) }
  })
  const selected = entries.find(e => e.g.id === context)
  const decision = selected && !selected.joined && ['open', 'booked'].includes(selected.g.engine.state)
    ? evaluate(rule, selected.g, entries) : {}
  return { rule, expired: datesList[5] < day, weeks, months, ...decision }
}
