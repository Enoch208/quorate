import { randomBytes } from 'node:crypto'
import type { Command, TestnetView } from '../../lib/testnet.ts'
import { Problem, validId } from '../payments/booking.ts'
import { digest, identify, login, type Profile, switchRole } from '../payments/config.ts'
import { service } from '../payments/service.ts'
import type { DB } from '../payments/store.ts'

const denied = () => new Problem('Check your desk, access code and selected role.')
const empty: TestnetView = { enabled: true, actor: null, slot: null, games: [], game: null, canCreate: false, reason: null }
const game = ['id', 'version']
const staffActions = new Set(['offer', 'reduce', 'publish', 'grant', 'close', 'cancel', 'confirm', 'reject', 'attendance'])

function independentDesk(view: TestnetView) {
  view.independent = true
  delete view.phoneOrigin
  delete view.wallet
  delete view.weekly
  delete view.inbox
  delete view.support
  const g = view.game
  if (!g) return
  delete g.walletRequest
  delete g.combine
  delete g.replacement
  if (view.actor !== 'P01') return
  delete g.admission
  delete g.weeklyCeiling
  delete g.weeklyVersion
  g.status = 'Not joined'
  g.canJoin = g.canLeave = g.canClaim = false
  g.paid = g.held = g.owed = g.released = g.received = '0.00'
  g.limit = null
  g.proofs = []
}

const fields = {
  login: ['code'], logout: [], switch: ['role'],
  offer: ['venue', 'resource', 'timeZone', 'startsAt', 'endsAt', 'deadline'],
  reduce: ['offer', 'floor', 'effectiveAt', 'attested'], publish: ['offer'],
  grant: [...game, 'calendarReference', 'attested'], confirm: game, reject: game, cancel: game,
  close: game, join: [...game, 'limit'], leave: game, claim: game,
  requestReplacement: game, keepPlace: game, waitForSeat: game, leaveWaitlist: game,
  acceptReplacement: [...game, 'limit'], declineReplacement: game,
  combine: ['game', 'version', 'operation'], attendance: ['game', 'request'],
  inbox: ['game', 'operation', 'message'], support: ['game', 'version', 'request'],
  weekly: ['operation', 'version', 'data'], practiceLineup: ['game', 'version', 'approval', 'accepted'],
} satisfies Partial<Record<Command['action'], string[]>>

export function deskCommand(data: unknown, id: string | null): Command {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw denied()
  const input = data as Command
  const { action } = input
  if (typeof action !== 'string' || !Object.hasOwn(fields, action)) throw denied()
  const required = [...fields[action as keyof typeof fields]]
  if (action === 'confirm' && 'calendar' in input) required.push('calendar')
  if ((action === 'join' || action === 'acceptReplacement') && 'weeklyVersion' in input) {
    if (!Number.isSafeInteger(input.weeklyVersion) || !input.weeklyVersion || input.weeklyVersion < 1) throw denied()
    required.push('weeklyVersion')
  }
  if (Object.keys(input).length !== required.length + 1 || !required.every(k => Object.hasOwn(input, k))) throw denied()
  if (action === 'login' && (typeof input.code !== 'string' || !input.code.trim() || input.code.length > 128)) throw denied()
  if (action === 'switch' && (typeof input.role !== 'string' || input.role === 'P10')) throw denied()
  const target = 'id' in input ? input.id : 'game' in input ? input.game : null
  if (target !== null && !validId(target)) throw denied()
  if (id && target !== id && !['login', 'logout', 'switch'].includes(action)) throw denied()
  return input
}

export function deskAccess(db: DB, p: Profile, origin: string) {
  const practice = !!p.practiceDigest && !!p.inventory?.practice && !p.operatorDesk
  if (p.judge || !p.phoneOrigin || !p.walletOrigin || p.standing || (!practice && !p.operatorDesk)) throw denied()
  const name = `__Host-quorate-desk-${digest(origin).slice(0, 12)}`
  const sessions = new Map<string, string>()
  const cookie = (key: string, age: number) =>
    `${name}=${key}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Strict`

  return async function request(id: string | null, cookies = '', data?: unknown, actor?: string) {
    if (id && !validId(id)) throw denied()
    const input = data === undefined ? undefined : deskCommand(data, id)
    const handle = cookies.split(/;\s*/).find(v => v.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''
    let token = sessions.get(handle) ?? ''
    const change = input?.action === 'login' || input?.action === 'switch'
    if (input?.action === 'logout') {
      sessions.delete(handle)
      return { view: empty, setCookie: cookie('', 0) }
    }
    if (input?.action === 'login') {
      token = login(p, input.code.trim(), practice) ?? ''
    } else if (input) {
      if (!actor || identify(p, token, practice) !== actor) throw denied()
      if (p.independent && !staffActions.has(input.action)) throw denied()
      if (input.action === 'switch') token = switchRole(p, token, input.role, practice) ?? ''
    }
    const current = identify(p, token, practice)
    if (!current || current === 'P10') {
      if (input) throw denied()
      sessions.delete(handle)
      return { view: empty }
    }
    const desk = practice && token.endsWith('.practice')
    const view = await service(db, p, current, id, change ? undefined : input, desk && current === 'P01' ? token : '')
    if (p.independent) independentDesk(view)
    if (desk) view.practiceDesk = true
    if (!change) return { view }
    if (input?.action === 'switch' && !sessions.has(handle)) throw denied()
    sessions.delete(handle)
    for (const [key, value] of sessions) if (!identify(p, value, practice)) sessions.delete(key)
    const key = randomBytes(32).toString('hex')
    sessions.set(key, token)
    return { view, setCookie: cookie(key, Math.max(0, Math.floor((Number(token.split('.')[1]) - Date.now()) / 1000))) }
  }
}
