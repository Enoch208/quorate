import { lstatSync, readFileSync } from 'node:fs'
import type { MandateAgent } from '../../lib/weekly.ts'
import { testnetChain } from '../fiber/index.ts'
import { validApprovalKey } from './mandate-signature.ts'
import type { Profile } from './config.ts'

export type Standing = { actor: string; origin: string; approvalKey?: string }

export function standingConfig(value: unknown, nodes: Profile['nodes']): Standing | undefined {
  if (value === undefined) return
  const fail = () => new Error('Check the standing player, dedicated wallet and approval origin.')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail()
  const { actor, origin, approvalKey } = value as Standing
  if (typeof actor !== 'string' || !/^P0[2-9]$/.test(actor) || nodes[actor]?.url !== 'standing://private' ||
    nodes[actor].token !== undefined || Object.keys(nodes[actor]).length !== 2 ||
    Object.keys(value).length !== (approvalKey === undefined ? 2 : 3) ||
    typeof origin !== 'string' || !URL.canParse(origin) || new URL(origin).origin !== origin ||
    !(origin.startsWith('https://') || /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(origin))) throw fail()
  if (approvalKey !== undefined && !validApprovalKey(approvalKey)) throw fail()
  return { actor, origin, approvalKey }
}

export function standingAgent(p: Profile, actor: string): MandateAgent | undefined {
  if (!p.standing || actor !== p.standing.actor) return
  return { ...p.standing, pool: p.pool, wallet: p.nodes[actor].key, chainHash: testnetChain }
}

export function workerNodes(p: Profile, file = process.env.QUORATE_STANDING_NODE) {
  if (!p.standing) return p.nodes
  const { actor, approvalKey, origin } = p.standing
  const fail = () => new Error('Provide the separately pinned standing wallet to its worker.')
  if (!file || !approvalKey) throw fail()
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077) throw fail()
  const entry = JSON.parse(readFileSync(file, 'utf8'))
  if (entry.actor !== actor || entry.wallet !== p.nodes[actor].key || entry.payee !== p.nodes.V.key ||
    entry.pool !== p.pool || entry.origin !== origin || entry.approvalKey !== approvalKey || entry.chainHash !== testnetChain ||
    typeof entry.url !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(entry.url) || !URL.canParse(entry.url) ||
    Object.values(p.nodes).some(n => n.url === entry.url) ||
    (entry.token !== undefined && (typeof entry.token !== 'string' || !entry.token))) throw fail()
  return { ...p.nodes, [actor]: { key: entry.wallet, url: entry.url, token: entry.token } }
}
