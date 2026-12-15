import { digest, type Profile } from './config.ts'
import { encode, type RecordGame } from './journal.ts'

const hour = 3600000

function finished(g: RecordGame, now: number) {
  const closed = ['cancelled', 'rejected', 'unfilled'].includes(g.engine.state) ||
    (g.engine.state === 'booked' && now >= Date.parse(g.slot.startsAt))
  return closed && g.engine.legs.every(l => l.status === 'paid' || (l.kind === 'hold' && l.status === 'released'))
}

export function nextPractice(p: Profile, games: RecordGame[], now: number) {
  if (p.operatorDesk || !p.practiceDigest || !p.slot || !p.inventory?.practice || !games.every(g => finished(g, now)))
    return null
  const base = Date.parse(p.slot.deadline)
  const offset = Math.floor((now + 110 * 60000 - base) / hour) * hour
  const shift = (time: string) => new Date(Date.parse(time) + offset).toISOString()
  const inventory = {
    ...p.inventory,
    resource: games.length ? `${p.inventory.resource.slice(0, 60)} ${games.length + 1}` : p.inventory.resource,
    endsAt: shift(p.inventory.endsAt),
  }
  const slot = { ...p.slot, deadline: shift(p.slot.deadline), startsAt: shift(p.slot.startsAt), inventory }
  return { slot, id: digest(encode([p.pool, slot])) }
}
