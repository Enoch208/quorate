import { digest, type Profile } from './config.ts'
import { terminal } from './engine-model.ts'
import { encode, type RecordGame } from './journal.ts'

const hour = 3600000

export function finished(g: RecordGame, now: number) {
  if (g.judgeSession) return ['booked', 'cancelled', 'rejected', 'unfilled'].includes(g.engine.state) &&
    g.engine.legs.every(leg => leg.kind !== 'hold' || terminal(leg))
  const closed = ['cancelled', 'rejected', 'unfilled'].includes(g.engine.state) ||
    (g.engine.state === 'booked' && now >= Date.parse(g.slot.startsAt))
  return closed && g.engine.legs.every(l => l.status === 'paid' || (l.kind === 'hold' && l.status === 'released'))
}

export function nextPractice(p: Profile, games: RecordGame[], now: number) {
  if (p.operatorDesk || !p.practiceDigest || !p.slot || !p.inventory?.practice || !games.every(g => finished(g, now)))
    return null
  const base = Date.parse(p.slot.deadline)
  const step = p.judge ? 5 * 60000 : hour
  const offset = Math.floor((now + (p.judge ? 15 : 110) * 60000 - base) / step) * step
  const start = Date.parse(p.slot.startsAt) + offset
  const available = p.judge ? games.reduce((at, game) => game.engine.state === 'booked' && game.inventory
    ? Math.max(at, Date.parse(game.inventory.endsAt)) : at, start) : start
  const shift = (time: string) => new Date(Date.parse(time) + offset + (available - start)).toISOString()
  const inventory = {
    ...p.inventory,
    resource: games.length ? `${p.inventory.resource.slice(0, 60)} ${games.length + 1}` : p.inventory.resource,
    endsAt: shift(p.inventory.endsAt),
  }
  const slot = { ...p.slot, deadline: new Date(base + offset).toISOString(), startsAt: shift(p.slot.startsAt), inventory }
  return { slot, id: digest(encode([p.pool, slot])) }
}
