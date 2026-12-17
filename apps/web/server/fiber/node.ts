import { check, localInfo, record } from './rpc.ts'

const secp = '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8'
const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]

function bech32m(payload: Buffer) {
  const prefix = Array.from('ckt', c => c.charCodeAt(0))
  const bits = [...payload].map(n => n.toString(2).padStart(8, '0')).join('')
  const words = []
  for (let i = 0; i < bits.length; i += 5) words.push(Number.parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2))
  const expanded = [...prefix.map(n => n >> 5), 0, ...prefix.map(n => n & 31)]
  let check = 1
  for (const word of [...expanded, ...words, 0, 0, 0, 0, 0, 0]) {
    const high = check >>> 25
    check = ((check & 0x1ffffff) << 5) ^ word
    for (let i = 0; i < generator.length; i++) {
      if ((high >> i) & 1) check ^= generator[i]
    }
  }
  check ^= 0x2bc830a3
  for (let i = 5; i >= 0; i--) words.push((check >>> (5 * i)) & 31)
  return `ckt1${words.map(n => alphabet[n]).join('')}`
}

export function fundingAddress(script: unknown) {
  if (script == null) return ''
  const data = record(script)
  check(data.code_hash === secp && data.hash_type === 'type' && typeof data.args === 'string'
    && /^0x[0-9a-f]{40}$/.test(data.args), 'FIBER_FUNDING_SCRIPT')
  return bech32m(Buffer.from(`00${secp.slice(2)}01${data.args.slice(2)}`, 'hex'))
}

export async function inspectNode(url: string, token?: string) {
  const { key, addresses, script } = await localInfo(url, token)
  const peer = Array.isArray(addresses) ? addresses.find((a): a is string =>
    typeof a === 'string' && /^\/(ip4|ip6|dns4|dns6|dns)\/[^/\s]+\/tcp\/\d+\/p2p\/[a-zA-Z0-9]+$/.test(a)) : undefined
  return { key, address: fundingAddress(script), peer: peer ?? '' }
}
