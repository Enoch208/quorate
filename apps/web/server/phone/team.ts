import { createHmac } from 'node:crypto'
import type { LiveGame, TestnetView } from '../../lib/testnet.ts'
import { publicTeamOrigin } from '../../lib/team-origin.ts'
import { Problem, validId } from '../payments/booking.ts'
import { players, type Profile } from '../payments/config.ts'
import { isPublicOrigin } from '../signer/request.ts'

export const teamPlayers = Object.freeze(players.filter(actor => actor !== 'P10'))

export function teamProfile(p: Profile) {
  return p.device === true && p.operatorDesk === true && !p.inventory?.practice &&
    !p.practiceDigest && !p.standing && !p.judge && isPublicOrigin(p.phoneOrigin) &&
    isPublicOrigin(p.walletOrigin) && p.phoneOrigin !== p.walletOrigin
}

export function validateTeamOrigin(p: Profile, teamOrigin: string, webPort?: number): string {
  const invalid = () => new Error('Use a separate private HTTPS port for the player invitations.')
  if (!teamProfile(p) || !isPublicOrigin(teamOrigin) || !p.phoneOrigin || !p.walletOrigin) throw invalid()
  const { hostname, port } = new URL(teamOrigin)
  if (hostname !== new URL(p.phoneOrigin).hostname || Number(port) < 1024 || Number(port) === webPort ||
    [p.phoneOrigin, p.walletOrigin].some(origin => new URL(origin).port === port)) throw invalid()
  return teamOrigin
}

export function validatePublicTeam(p: Profile, origin: string) {
  if (origin !== publicTeamOrigin || !teamProfile(p) ||
    [p.walletOrigin, p.phoneOrigin].some(value => !value || new URL(value).hostname === new URL(origin).hostname))
    throw new Error('Use the dedicated player site and a separate operator profile.')
  return publicTeamOrigin
}

export function playerInviteCode(p: Profile, id: string, actor: string): string {
  if (!teamProfile(p) || !validId(id) || !teamPlayers.includes(actor) || !/^[a-f0-9]{64}$/.test(p.codes[actor]))
    throw new Problem('Choose a player on a current venue invitation.')
  const terms = ['team-code-v1', p.pool, p.phoneOrigin, p.walletOrigin, id, actor, p.codes[actor]]
  return createHmac('sha256', p.key).update(JSON.stringify(terms)).digest('hex').slice(0, 16)
}

export function playerView(view: TestnetView): TestnetView {
  const { game, actor, enabled, reason } = view
  if (!game || !actor || !teamPlayers.includes(actor) || game.inventory?.practice !== false)
    throw new Problem('Check the invitation and your player access code.')
  const restricted = game.weeklyVersion !== undefined
  const personal: LiveGame = {
    id: game.id, version: game.version, state: game.state, status: game.status,
    venue: game.venue, startsAt: game.startsAt, deadline: game.deadline, total: game.total,
    inventory: game.inventory, reduction: game.reduction, count: game.count, pendingCount: game.pendingCount,
    price: game.price, nextPrice: game.nextPrice, limit: game.limit,
    held: game.held, paid: game.paid, released: game.released, owed: game.owed, received: game.received,
    totals: game.totals, proofs: game.proofs, admission: game.admission,
    reference: game.admission?.role === 'player' ? game.reference : null,
    canJoin: game.canJoin && !restricted, canLeave: game.canLeave, canClaim: game.canClaim,
    captain: false, canClose: false, canCancel: false, canReject: false, canConfirm: false,
    warning: restricted && !game.limit ? 'Ask the captain to check your place before joining.' : game.warning,
  }
  return {
    enabled, reason, actor, phone: true, teamInvite: true, wallet: 'prepared', game: personal,
    slot: null, canCreate: false, games: [],
  }
}
