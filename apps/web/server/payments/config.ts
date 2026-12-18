import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { display, pitch } from '@quorate/domain'
import type { Slot } from '../../lib/testnet.ts'
import { createFiber, testnetChain } from '../fiber/index.ts'
import { endpoint } from '../fiber/rpc.ts'
import { type Judge, judgeConfig } from './judge-config.ts'
import { type Standing, standingConfig } from './standing-config.ts'
import { isPublicOrigin } from '../signer/request.ts'
import { type InventoryConfig, inventoryConfig } from './inventory.ts'

type NodeConfig = { key: string; url: string; token?: string }
export type Profile = {
  judge?: Judge
  standing?: Standing
  device?: boolean
  independent?: boolean
  verificationPeer?: NodeConfig
  phoneOrigin?: string
  operatorDesk?: boolean
  practiceDigest?: string
  inventory?: InventoryConfig
  walletOrigin?: string
  nodes: Record<string, NodeConfig>
  codes: Record<string, string>
  key: Buffer
  pool: string
  slot: Slot | null
  database: string
}
export const digest = (data: string) => createHash('sha256').update(data).digest('hex')
export const players = Array.from({ length: 10 }, (_, i) => `P${String(i + 1).padStart(2, '0')}`)
export const identities = ['V', ...players]
const hex = /^[a-f0-9]{64}$/
const localGateway = /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/

export function requiresSignature(p: Profile, actor: string | null) {
  return p.independent ? actor !== null && players.includes(actor) : Boolean(p.walletOrigin && actor === 'P10')
}

// The previously tested peer is a read-only channel reference. It must never
// replace one of the ten browser gateways, even while a player is offline.
function independentNodes(nodes: Profile['nodes'], peer: NodeConfig | undefined, key: string) {
  if (!peer) throw new Error('Provide a separate verified channel for the venue.')
  const pins = new Set([key, nodes.V.token, peer.token])
  const verification = endpoint(peer)
  createFiber(nodes, testnetChain, true)
  for (const actor of identities) {
    const node = nodes[actor]
    if (node.key === verification.key || new URL(node.url).href === verification.address)
      throw new Error('Keep the venue verification channel separate from the players.')
    if (actor === 'V') continue
    if (!localGateway.test(node.url) || !node.token || !hex.test(node.token) || pins.has(node.token))
      throw new Error('Each browser needs its own private signing gateway and token.')
    pins.add(node.token)
  }
}

export function hasSubstitute(p: Profile) {
  return Boolean((p.operatorDesk || p.practiceDigest) && p.nodes.P11 && p.codes.P11)
}

export const channelPlayers = (p: Profile) => hasSubstitute(p) ? [...players, 'P11'] : players
const accounts = (p: Profile) => hasSubstitute(p) ? [...identities, 'P11'] : identities

export function readProfile(path = process.env.QUORATE_FIBER_CONFIG, pair = false): Profile {
  if (!path) throw new Error('Choose a private configuration file with mode 600.')
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
    throw new Error('Choose a locally owned private configuration file with mode 600.')
  }
  const { nodes, codes, key, chain, slot, database, inventory, walletOrigin, phoneOrigin, practiceDigest: rawDigest, operatorDesk,
    device, independent, verificationPeer, standing: rawStanding, exactEight, judge: rawJudge } = JSON.parse(readFileSync(path, 'utf8'))
  const judge = judgeConfig(rawJudge)
  const practiceDigest = judge && rawDigest === undefined && typeof key === 'string' ? digest(`practice/${key}`) : rawDigest
  if (
    chain !== testnetChain ||
    typeof key !== 'string' ||
    !hex.test(key) ||
    typeof database !== 'string' ||
    !/^postgres(ql)?:\/\//.test(database)
  )
    throw new Error('Invalid testnet configuration.')
  const keys = new Set<string>()
  const grants = new Set<string>()
  const substitute = Object.hasOwn(nodes, 'P11') || Object.hasOwn(codes, 'P11')
  if ((independent !== undefined || verificationPeer !== undefined) &&
    (independent !== true || device !== true || operatorDesk !== true || rawStanding !== undefined || pair || substitute))
    throw new Error('Use a dedicated venue profile with ten browser wallets.')
  if (judge && (substitute || !practiceDigest || inventory?.practice !== true || rawStanding !== undefined ||
    operatorDesk !== undefined || device !== undefined || phoneOrigin !== undefined || walletOrigin !== undefined ||
    exactEight !== undefined || slot?.reduction !== undefined || (slot?.total !== undefined && slot.total !== display(pitch))))
    throw new Error('Use a dedicated judge practice profile with ten prepared wallets.')
  if (substitute && !operatorDesk && !practiceDigest)
    throw new Error('Use a separate operator or practice profile for a substitute wallet.')
  const required = substitute ? [...identities, 'P11'] :
    pair && !judge && Object.keys(nodes).length === 2 ? identities.slice(0, 2) : identities
  for (const actor of required) {
    const node = nodes[actor]
    if (
      !node ||
      typeof node.key !== 'string' ||
      !/^0[23][a-f0-9]{64}$/.test(node.key) ||
      typeof node.url !== 'string' ||
      (node.token !== undefined && typeof node.token !== 'string') ||
      typeof codes[actor] !== 'string' ||
      !hex.test(codes[actor]) ||
      grants.has(codes[actor]) ||
      keys.has(node.key)
    )
      throw new Error('Each prepared wallet needs a unique identity and access code.')
    keys.add(node.key)
    grants.add(codes[actor])
  }
  if (Object.keys(nodes).length !== required.length || Object.keys(codes).length !== required.length) {
    throw new Error('Unexpected node or grant.')
  }
  if (judge) {
    if (required.some(id => Object.keys(nodes[id]).some(field => !['key', 'url', 'token'].includes(field))))
      throw new Error('Use prepared node settings for every judge wallet.')
    createFiber(nodes, chain)
  }
  if (substitute && (!URL.canParse(nodes.P11.url) || identities.some(id =>
    URL.canParse(nodes[id].url) && new URL(nodes[id].url).href === new URL(nodes.P11.url).href))) {
    throw new Error('Use a distinct Fiber RPC address for the substitute.')
  }
  if (operatorDesk !== undefined && (operatorDesk !== true || practiceDigest !== undefined ||
    inventory !== undefined || slot !== undefined || !walletOrigin)) throw new Error('Use a dedicated venue profile.')
  if (!operatorDesk && (
    typeof slot?.venue !== 'string' ||
    slot.venue.trim().length < 2 ||
    slot.venue.length > 80 ||
    typeof slot.startsAt !== 'string' ||
    typeof slot.deadline !== 'string' ||
    !(Date.parse(slot.startsAt) > Date.parse(slot.deadline))
  ))
    throw new Error('Check the venue and booking window.')
  const offer = operatorDesk ? null : {
    venue: slot.venue.trim(),
    startsAt: new Date(slot.startsAt).toISOString(),
    deadline: new Date(slot.deadline).toISOString(),
    total: display(pitch),
  }
  if (phoneOrigin !== undefined && (!isPublicOrigin(phoneOrigin) || !isPublicOrigin(walletOrigin) ||
    phoneOrigin === walletOrigin || (!operatorDesk && !practiceDigest))) throw new Error('Check the two dedicated phone origins.')
  if (device !== undefined && (device !== true || !phoneOrigin || !walletOrigin))
    throw new Error('A browser node needs separate HTTPS invitation and wallet origins.')
  if (walletOrigin !== undefined) {
    const gateway = nodes.P10
    if (typeof walletOrigin !== 'string' || (!phoneOrigin && !localGateway.test(walletOrigin)) || !URL.canParse(walletOrigin) ||
      !gateway || !localGateway.test(gateway.url) || !URL.canParse(gateway.url) || gateway.url === walletOrigin ||
      typeof gateway.token !== 'string' || !hex.test(gateway.token)) throw new Error('Check the local signer and gateway.')
  }
  if (independent) independentNodes(nodes, verificationPeer, key)
  const calendar = offer ? inventoryConfig(inventory, offer) : undefined
  if (slot?.exactEight !== undefined || (exactEight !== undefined && (
    exactEight !== true || !calendar || slot.reduction !== undefined || substitute || practiceDigest !== undefined ||
    operatorDesk !== undefined || walletOrigin !== undefined || phoneOrigin !== undefined || rawStanding !== undefined ||
    device !== undefined || (slot.total !== undefined && slot.total !== display(pitch)) || required.length !== identities.length
  ))) throw new Error('Use a dedicated eight-player calendar slot with individual access codes and a total of 72.00 test CKB.')
  if (practiceDigest !== undefined && (typeof practiceDigest !== 'string' || !hex.test(practiceDigest) ||
    grants.has(practiceDigest) || (!walletOrigin && !judge) || !calendar?.practice)) throw new Error('Use a separate local practice profile.')
  const standing = standingConfig(rawStanding, nodes)
  if (standing && (practiceDigest || pair || (!calendar && !operatorDesk)))
    throw new Error('Standing wallets require a dedicated venue profile with no shared login.')
  const scope = [chain, ...keys, digest(key)]
  if (exactEight) scope.push('exact-eight.v1')
  if (standing) scope.push('standing.v1', standing.actor, standing.origin)
  if (walletOrigin) scope.push(walletOrigin, nodes.P10.url)
  if (phoneOrigin) scope.push('phone', phoneOrigin)
  if (device) scope.push('device')
  if (independent) scope.push('independent.v1', ...players.map(actor => nodes[actor].url))
  if (practiceDigest) scope.push('local-practice')
  if (judge) scope.push('judge.v1')
  if (operatorDesk) scope.push('operator-desk')
  return {
    nodes, codes, key: Buffer.from(key, 'hex'), pool: digest(JSON.stringify(scope)),
    slot: offer && { ...offer, inventory: calendar, ...(exactEight && { exactEight: true }) },
    database, standing, inventory: calendar, walletOrigin, phoneOrigin, practiceDigest, operatorDesk, device,
    ...(independent && { independent, verificationPeer }), ...(judge && { judge }),
  }
}

function signature(p: Profile, actor: string, expires: string, desk = false) {
  const terms = ['session', p.pool, actor, p.codes[actor], expires]
  if (desk) terms.push('practice', p.practiceDigest ?? '')
  return createHmac('sha256', p.key).update(terms.join('/')).digest('hex')
}

export function guideToken(p: Profile, actor: string) {
  if (!p.judge || !p.practiceDigest || !p.inventory?.practice || !identities.includes(actor))
    throw new Error('A prepared practice wallet is required.')
  const expires = String(Date.now() + 300_000)
  return [actor, expires, signature(p, actor, expires, true), 'practice'].join('.')
}

function deskActor(p: Profile, actor: string) {
  return p.independent ? actor === 'V' || actor === 'P01' : !(p.phoneOrigin && actor === 'P10')
}

export function login(p: Profile, code: string, local = false) {
  if (p.judge) return null
  const input = Buffer.from(digest(code))
  const expires = String(Date.now() + 12 * 3600_000)
  if (local && p.inventory?.practice && p.practiceDigest && timingSafeEqual(input, Buffer.from(p.practiceDigest))) {
    return ['P01', expires, signature(p, 'P01', expires, true), 'practice'].join('.')
  }
  const actor = accounts(p).find(id => timingSafeEqual(input, Buffer.from(p.codes[id])))
  if (!actor || !deskActor(p, actor)) return null
  return [actor, expires, signature(p, actor, expires)].join('.')
}

export function identify(p: Profile, session = '', local = false) {
  const parts = session.split('.')
  const [actor, expires, mac, scope] = parts
  if (p.judge && scope !== 'practice') return null
  if (parts.length !== 3 && !(parts.length === 4 && scope === 'practice' && local && p.inventory?.practice && p.practiceDigest)) return null
  if (!deskActor(p, actor) || !accounts(p).includes(actor) || !/^\d{13}$/.test(expires) || Number(expires) <= Date.now() || !hex.test(mac ?? ''))
    return null
  return timingSafeEqual(Buffer.from(mac), Buffer.from(signature(p, actor, expires, scope === 'practice'))) ? actor : null
}

export function switchRole(p: Profile, session: string, role: string, local: boolean) {
  if (p.judge || !deskActor(p, role)) return null
  if (!accounts(p).includes(role) || !session.endsWith('.practice') || !identify(p, session, local)) return null
  const expires = session.split('.')[1]
  return [role, expires, signature(p, role, expires, true), 'practice'].join('.')
}
