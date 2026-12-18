import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Command, TestnetView } from '../../lib/testnet.ts'
import { publicTeamOrigin } from '../../lib/team-origin.ts'
import { Problem, validId } from '../payments/booking.ts'
import { digest, players, type Profile } from '../payments/config.ts'
import { service } from '../payments/service.ts'
import { inboxCommand } from '../payments/inbox.ts'
import { phoneSupport } from '../payments/support.ts'
import { phoneWeekly } from '../payments/weekly.ts'
import type { DB } from '../payments/store.ts'
import { invitedPlayers, playerInviteCode, playerView, publicProfiles, teamProfile, validateTeamOrigin } from './team.ts'

export { playerInviteCode, validateTeamOrigin }

const lifetime = 12 * 3600
export const cookieName = '__Host-quorate-phone'
export const deviceCookieName = '__Host-quorate-device-invite'
export const teamCookieName = '__Host-quorate-team-invite'
const cookie = (name: string, token: string) =>
  `${name}=${token}; Max-Age=${token ? lifetime : 0}; Path=/; Secure; HttpOnly; SameSite=Strict`

function signature(p: Profile, id: string, owner: string, expires: string, teamOrigin?: string) {
  const terms = !p.independent && owner === 'P10'
    ? ['phone-v1', p.pool, p.phoneOrigin, p.walletOrigin, id, owner, p.codes[owner], expires]
    : [p.independent ? 'device-session-v1' : 'team-session-v1', p.pool, p.phoneOrigin, p.walletOrigin,
        teamOrigin ?? p.phoneOrigin, id, owner, p.codes[owner], expires]
  return createHmac('sha256', p.key).update(JSON.stringify(terms)).digest('hex')
}

function authorised(p: Profile, id: string, owner: string, token: string, teamOrigin?: string) {
  const [expires, tag, extra] = token.split('.')
  return !extra && token.length === 78 && /^\d{13}$/.test(expires) && Number(expires) > Date.now() &&
    /^[a-f0-9]{64}$/.test(tag) && timingSafeEqual(Buffer.from(signature(p, id, owner, expires, teamOrigin)), Buffer.from(tag))
}

export function phoneCommand(data: unknown, id: string): Command {
  const invalid = () => new Problem('Use your phone invitation to review the booking.')
  if (!data || typeof data !== 'object' || Array.isArray(data) || !validId(id)) throw invalid()
  const fields = Object.keys(data).length
  const { action, code, id: target, version, limit, game, operation, weeklyVersion } = data as Record<string, unknown>
  if (action === 'login' && fields === 2 && typeof code === 'string' && code.length <= 128)
    return { action, code: code.trim() }
  if (action === 'logout' && fields === 1) return { action }
  if (action === 'inbox') return inboxCommand(data, id)
  if (action === 'support') return phoneSupport(data, id)
  if (action === 'weekly') return phoneWeekly(data, id)
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) throw invalid()
  if (action === 'combine' && fields === 4 && game === id &&
    (operation === 'six' || operation === 'four' || operation === 'withdraw' || operation === 'decline'))
    return { action, game: id, version, operation }
  if (target !== id) throw invalid()
  if (fields === 3 && (action === 'claim' || action === 'leave' || action === 'requestReplacement' ||
    action === 'keepPlace' || action === 'waitForSeat' || action === 'leaveWaitlist' || action === 'declineReplacement')) return { action, id, version }
  if ((action === 'join' || action === 'acceptReplacement') && typeof limit === 'string') {
    if (fields === 4) return { action, id, version, limit }
    if (fields === 5 && typeof weeklyVersion === 'number' && Number.isSafeInteger(weeklyVersion) && weeklyVersion > 0)
      return { action, id, version, limit, weeklyVersion }
  }
  throw invalid()
}

export async function access(
  db: DB, profiles: Profile[], id: string, token: string, data?: unknown, actor?: string, teamOrigin?: string,
): Promise<{ view: TestnetView; setCookie?: string }> {
  const denied = () => new Problem('Check the invitation and your player access code.')
  if (teamOrigin === publicTeamOrigin) publicProfiles(profiles, teamOrigin)
  else if (profiles.some(p => p.independent)) throw denied()
  else if (teamOrigin !== undefined) {
    if (profiles.length !== 1) throw denied()
    validateTeamOrigin(profiles[0], teamOrigin)
  }
  const name = teamOrigin ? teamCookieName : profiles[0]?.device ? deviceCookieName : cookieName
  const empty: TestnetView = {
    enabled: true, reason: null, phone: true, actor: null, slot: null, game: null, games: [], canCreate: false,
    ...(teamOrigin ? { teamInvite: true } : { device: profiles[0]?.device }),
  }
  if (!validId(id)) throw new Problem('Open the original invitation.')
  const input = data === undefined ? undefined : phoneCommand(data, id)
  if (input?.action === 'logout') return { view: empty, setCookie: cookie(name, '') }
  if (!input && !token) return { view: empty }
  const login = input?.action === 'login' ? Buffer.from(digest(input.code)) : null
  const candidates = profiles.flatMap(p => {
    if (!p.phoneOrigin || !p.walletOrigin) return []
    const owners = teamOrigin ? invitedPlayers(p) : teamProfile(p) ? players : ['P10']
    return owners.filter(owner => login
      ? timingSafeEqual(login, Buffer.from(!p.independent && owner === 'P10' ? p.codes.P10 : digest(playerInviteCode(p, id, owner))))
      : authorised(p, id, owner, token, teamOrigin)).map(owner => ({ profile: p, owner }))
  })
  if (!candidates.length) {
    if (input) throw denied()
    return { view: empty }
  }
  const [row] = await db`SELECT pool, data::jsonb->'inventory' @> '{"mode":"operator","practice":false}'::jsonb AS venue,
      data::jsonb->'inventory'->>'grantedAt' IS NOT NULL AS granted
    FROM q_games WHERE id=${id}`
  const matches = candidates.filter(c => c.profile.pool === row?.pool)
  if (matches.length !== 1) throw denied()
  const { profile, owner } = matches[0]
  const scoped = profile.independent || owner !== 'P10'
  if (teamOrigin === publicTeamOrigin && !row.granted) throw denied()
  if (scoped && (!row.venue || (login && profiles.some(p => Object.values(p.codes).includes(login.toString()))))) throw denied()
  if (input && !login) {
    if (actor !== owner || (scoped && (!['join', 'leave', 'claim'].includes(input.action) || 'weeklyVersion' in input))) throw denied()
    if (scoped && input.action === 'join') {
      const [plan] = await db`SELECT 1 FROM q_weekly_rules WHERE pool=${profile.pool} AND actor=${owner} LIMIT 1`
      if (plan) throw new Problem('Ask the captain to check your place before joining.')
    }
  }
  const view = await service(db, profile, owner, id, login ? undefined : input)
  const expires = String(Date.now() + lifetime * 1000)
  return {
    view: scoped ? playerView(profile, view) :
      { ...view, phone: true, phoneWalletOrigin: profile.walletOrigin, device: profile.device, games: [], slot: null },
    setCookie: login ? cookie(name, `${expires}.${signature(profile, id, owner, expires, teamOrigin)}`) : undefined,
  }
}
