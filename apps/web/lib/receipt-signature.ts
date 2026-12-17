export const reportKey = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2vKVMX4gBerQaWMPnvJCMloROMToskFKzLVeYBIWufuh7diTCuYVDbw/ROhGchgv6opSav6cp1VYRcvCy2eHIQ=='

const decode = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))

export async function signedReview(file: unknown, game: string, digest: string, transfers: number) {
  if (!file || typeof file !== 'object' || !('report' in file) || !('signature' in file) ||
    typeof file.signature !== 'string' || Object.keys(file).length !== 2) throw new Error('Missing signature')
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256' }
  const key = await crypto.subtle.importKey('spki', decode(reportKey), algorithm, false, ['verify'])
  const message = new TextEncoder().encode(JSON.stringify(file.report))
  if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, decode(file.signature), message))
    throw new Error('Invalid report signature')
  const row = file.report as Record<string, unknown>
  if (row.schema !== 'quorate-wallet-audit-v1' || row.network !== 'CKB testnet' || row.game !== game ||
    row.sha256 !== digest || row.transfers !== transfers || typeof row.run !== 'string' || !/^[0-9a-f]{12}$/.test(row.run) ||
    typeof row.commitment !== 'string' || !/^[0-9a-f]{64}$/.test(row.commitment) ||
    typeof row.auditedAt !== 'string' || new Date(row.auditedAt).toISOString() !== row.auditedAt)
    throw new Error('Wrong recording')
  return { run: row.run, auditedAt: row.auditedAt }
}
