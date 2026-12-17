import { randomBytes } from 'node:crypto'
import { display, football } from '@quorate/domain'
import type { LiveView, Play } from '../../lib/live.ts'
import { Problem, validId } from '../payments/booking.ts'
import { digest, guideToken, type Profile } from '../payments/config.ts'
import { liveView } from '../payments/live-view.ts'
import { service } from '../payments/service.ts'
import type { DB } from '../payments/store.ts'

const invalid = () => new Problem('Refresh to check the current game before continuing.')

export function visitorCommand(data: unknown): Play {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('action' in data)) throw invalid()
  const fields = Object.keys(data)
  if (data.action === 'start' && fields.length === 1) return { action: 'start' }
  if (data.action !== 'join' || fields.length !== 4 || !('id' in data) || !validId(data.id) ||
    !('version' in data) || typeof data.version !== 'number' || !Number.isSafeInteger(data.version) || data.version < 1 ||
    !('limit' in data) || typeof data.limit !== 'string' || !football.some(rate => display(rate.share) === data.limit))
    throw invalid()
  return { action: 'join', id: data.id, version: data.version, limit: data.limit }
}

export function visitorAccess(db: DB, p: Profile, origin: string) {
  if (!p.judge || p.judge.origin !== origin || !p.inventory?.practice || !p.practiceDigest ||
    p.phoneOrigin || p.walletOrigin || p.operatorDesk || p.device || p.standing) throw invalid()
  const name = `__Host-quorate-live-${digest(origin).slice(0, 12)}`
  return async function visit(id: string | null, cookies = '', data?: unknown, actor?: string):
    Promise<{ view: LiveView; setCookie?: string }> {
    if (id !== null || actor !== undefined) throw invalid()
    const matches = cookies.split(/;\s*/).filter(value => value.startsWith(`${name}=`))
    const key = matches.length === 1 ? matches[0].slice(name.length + 1) : ''
    const expiry = /^[a-f0-9]{64}\.(\d{13})$/.exec(key)
    const session = expiry && Number(expiry[1]) > Date.now() ? digest(key) : ''
    if (data === undefined) return { view: await liveView(db, p, session) }
    const input = visitorCommand(data)
    if (input.action === 'join') {
      if (!session) throw invalid()
      await service(db, p, 'P10', input.id, input, guideToken(p, 'P10'), session)
      return { view: await liveView(db, p, session) }
    }
    const handle = `${randomBytes(32).toString('hex')}.${Date.now() + 43_200_000}`
    const run = digest(handle)
    const token = guideToken(p, 'P01')
    const { offer, reason } = await service(db, p, 'P01', null, undefined, token, run)
    if (!offer) throw new Problem(reason ?? 'The practice pitch is unavailable. Please try again shortly.')
    await service(db, p, 'P01', null, { action: 'publish', offer }, token, run)
    return {
      view: await liveView(db, p, run),
      setCookie: `${name}=${handle}; Max-Age=43200; Path=/; Secure; HttpOnly; SameSite=Strict`,
    }
  }
}
