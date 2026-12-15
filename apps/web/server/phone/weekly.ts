import type { Command } from '../../lib/testnet.ts'
import { Problem, validId } from '../payments/booking.ts'
import { identify, login, type Profile } from '../payments/config.ts'
import { service } from '../payments/service.ts'
import type { DB } from '../payments/store.ts'
import { phoneCommand } from './access.ts'

export const weeklyCookieName = '__Host-quorate-weekly'

const denied = () => new Problem('Use the dedicated weekly wallet and its access code.')

function weeklyCommand(data: unknown, id: string | null): Command {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw denied()
  const input = data as Command
  const fields = Object.keys(input).length
  if (input.action === 'login' && fields === 2 && typeof input.code === 'string' && input.code.length <= 128)
    return { action: 'login', code: input.code.trim() }
  if (input.action === 'logout' && fields === 1) return input
  // changeWeekly validates the complete operation, revision, terms and signature.
  if (input.action === 'weekly' && (!id || input.data?.context === id)) return input
  if (input.action === 'inbox' && fields === 4) return input
  if (input.action === 'support' && fields === 4 && (!id || input.game === id)) return input
  if (input.action === 'claim' || input.action === 'leave') return phoneCommand(data, id ?? input.id)
  throw denied()
}

export async function weeklyAccess(
  db: DB, p: Profile, id: string | null, token: string, data?: unknown, actor?: string,
) {
  if (!p.standing || (id !== null && !validId(id))) throw denied()
  const input = data === undefined ? undefined : weeklyCommand(data, id)
  const change = input?.action === 'login' || input?.action === 'logout'
  if (input?.action === 'login') token = login(p, input.code) ?? ''
  if (input?.action === 'logout') token = ''
  const owner = identify(p, token)
  if (owner !== p.standing.actor) {
    if (input && input.action !== 'logout') throw denied()
    return {
      view: { enabled: true, weeklyPhone: true, reason: null, actor: null, slot: null, game: null, games: [], canCreate: false },
      setCookie: token || change ? cookie('') : undefined,
    }
  }
  if (input && !change && (!p.standing.approvalKey || actor !== owner)) throw denied()
  const view = await service(db, p, owner, id, change ? undefined : input)
  view.weeklyPhone = true
  // The worker cannot start until the operator pins the browser's public key.
  if (!p.standing.approvalKey) view.reason = null
  return { view, setCookie: change ? cookie(token) : undefined }
}

function cookie(token: string) {
  return `${weeklyCookieName}=${token}; Max-Age=${token ? 43200 : 0}; Path=/; Secure; HttpOnly; SameSite=Strict`
}
