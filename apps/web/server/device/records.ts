import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { check, endpoint, hash, type NodeConfig, testnetChain } from '../fiber/rpc.ts'
import { ownerOnly } from '../signer/config.ts'
import { digest, match } from '../signer/request.ts'

type Settings = {
  actor?: string
  origin: string
  code: string
  phoneOrigin?: string
  gatewayPort: number
  token: string
  venue: NodeConfig
  pairUntil?: number
}

export function pairingOpen(config: Pick<Settings, 'pairUntil'>) {
  const { pairUntil } = config
  check(pairUntil === undefined || Number.isSafeInteger(pairUntil), 'DEVICE_PAIRING_EXPIRY')
  return pairUntil === undefined || pairUntil > Date.now()
}

export function validPairingCode(config: Pick<Settings, 'code' | 'pairUntil'>, code: unknown) {
  return typeof code === 'string' && pairingOpen(config) && match(code, config.code)
}

export const scopeFor = (config: Pick<Settings, 'origin' | 'venue' | 'token' | 'actor'>) =>
  digest(JSON.stringify([testnetChain, config.origin, config.venue.key, config.token, ...(config.actor === undefined ? [] : [config.actor])]))

export function walletDestinations(db: DatabaseSync, phoneOrigin?: string) {
  const row = db.prepare('SELECT funded,invitation FROM onboarding WHERE id=1').get()
  const recent = db.prepare("SELECT game FROM decisions WHERE decision='approved' ORDER BY recorded DESC, rowid DESC LIMIT 1").get()
  const gameId = (id: unknown) => phoneOrigin && typeof id === 'string' && /^[0-9a-f]{48}$/.test(id) ? id : null
  const invite = gameId(row?.invitation)
  const receipt = gameId(recent?.game)
  return {
    funded: row?.funded === 1,
    invite: invite ? `${phoneOrigin}/dashboard/testnet/${invite}` : null,
    ...(receipt && { receipt }),
  }
}

export function deviceJournal(file: string, readOnly = true) {
  ownerOnly(file)
  const config: Settings = JSON.parse(readFileSync(file, 'utf8'))
  const path = `${file}.sqlite`
  ownerOnly(path)
  const db = new DatabaseSync(path, { readOnly })
  try {
    const row = db.prepare('SELECT * FROM binding WHERE id=1').get()
    check(row && row.scope === scopeFor(config), 'DEVICE_SCOPE_CHANGED')
    return { db, config, row }
  } catch (error) {
    db.close()
    throw error
  }
}

export function registered({ row, config }: ReturnType<typeof deviceJournal>) {
  check(row.auth && typeof row.pubkey === 'string' && typeof row.funding === 'string', 'DEVICE_NOT_PAIRED')
  check(Number.isInteger(config.gatewayPort) && config.gatewayPort > 0 && config.gatewayPort < 65536)
  const P10 = { url: `http://127.0.0.1:${config.gatewayPort}`, token: config.token, key: row.pubkey }
  const V = config.venue
  const player = endpoint(P10)
  const venue = endpoint(V)
  check(player.key !== venue.key && player.address !== venue.address)
  return { player, venue, funding: JSON.parse(row.funding), nodes: { V, P10 } }
}

export function acceptedChannel(file: string) {
  const path = `${file}.channel`
  ownerOnly(path)
  return hash(readFileSync(path, 'utf8'))
}
