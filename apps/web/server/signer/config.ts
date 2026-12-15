import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { check, endpoint, FiberError, type NodeConfig } from '../fiber/rpc.ts'
import { isPublicOrigin } from './request.ts'

export type SignerConfig = {
  actor: 'P10'
  player: NodeConfig
  venue: NodeConfig
  port: number
  publicOrigin?: string
  gatewayPort: number
  gatewayToken: string
  pairingCode: string
}

export function approvalOrigin({ port, publicOrigin }: SignerConfig) {
  if (publicOrigin === undefined) return `http://127.0.0.1:${port}`
  check(isPublicOrigin(publicOrigin), 'SIGNER_ORIGIN')
  return publicOrigin
}

export async function requirePrivateNode(player: NodeConfig) {
  await endpoint(player).identity()
  try {
    await endpoint({ key: player.key, url: player.url }).identity()
  } catch (error) {
    if (error instanceof FiberError && error.code === 'FIBER_RPC_AUTH') return
    throw error
  }
  throw new FiberError('SIGNER_ANONYMOUS_RPC')
}

export function ownerOnly(path: string, directory = false) {
  const stat = lstatSync(path)
  check(realpathSync(path) === path && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) &&
    stat.uid === process.getuid?.() && !(stat.mode & 0o077), 'SIGNER_PERMISSIONS')
}

export function readConfig(path: string): SignerConfig {
  check(path && isAbsolute(path), 'SIGNER_CONFIG')
  ownerOnly(dirname(path), true)
  ownerOnly(path)
  const config: SignerConfig = JSON.parse(readFileSync(path, 'utf8'))
  const { actor, player, venue, port, gatewayPort, pairingCode, gatewayToken } = config
  const ports = [port, gatewayPort]
  check(actor === 'P10' && typeof pairingCode === 'string' && /^[0-9a-f]{32}$/.test(pairingCode) &&
    typeof gatewayToken === 'string' && /^[0-9a-f]{64}$/.test(gatewayToken) && !gatewayToken.includes(pairingCode), 'SIGNER_CONFIG')
  check(ports.every(n => Number.isInteger(n) && n >= 1024 && n <= 65535) && port !== gatewayPort, 'SIGNER_PORT')
  approvalOrigin(config)
  const nodes = [endpoint(player), endpoint(venue)]
  check(player.key !== venue.key && nodes[0].address !== nodes[1].address, 'SIGNER_NODES')
  for (const node of nodes) {
    const url = new URL(node.address)
    check(!ports.includes(Number(url.port)), 'SIGNER_PORT')
  }
  check(['127.0.0.1', '[::1]', 'localhost'].includes(new URL(nodes[0].address).hostname), 'SIGNER_LOCAL')
  check(player.token && player.token !== gatewayToken && venue.token !== gatewayToken && player.token !== venue.token, 'SIGNER_CONFIG')
  return config
}
