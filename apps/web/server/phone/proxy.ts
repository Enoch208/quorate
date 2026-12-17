import type { IncomingMessage, ServerResponse } from 'node:http'
import { Problem } from '../payments/booking.ts'

export function limitRequests() {
  const windows = new Map<string, { until: number; remaining: number }>()
  return (key: string, count: number) => {
    const now = Date.now()
    if (windows.size > 256) for (const [id, entry] of windows) if (entry.until <= now) windows.delete(id)
    const old = windows.get(key)
    if (!old || old.until <= now) windows.set(key, { until: now + 60000, remaining: count - 1 })
    else if (old.remaining <= 0) throw new Problem('Too many requests. Wait a minute before trying again.')
    else old.remaining--
  }
}

export async function body(req: IncomingMessage, origin: string, max: number) {
  if (req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin' ||
    req.headers['content-type']?.split(';')[0] !== 'application/json' || req.headers['content-encoding'] ||
    Number(req.headers['content-length']) > max) throw new Problem('Open the original invitation in your browser.')
  const chunks: Buffer[] = []
  let length = 0
  for await (const part of req) {
    length += part.length
    if (length > max) throw new Problem('Request too large.')
    chunks.push(part)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function relay(res: ServerResponse, port: number, path: string, options: RequestInit = {}) {
  const upstream = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...options, signal: AbortSignal.timeout(25_000), redirect: 'error',
  })
  for (const key of ['content-type', 'content-security-policy', 'cross-origin-resource-policy',
    'cross-origin-opener-policy', 'cross-origin-embedder-policy']) {
    const value = upstream.headers.get(key)
    if (value) res.setHeader(key, value)
  }
  if (upstream.status >= 500) throw new Error('Local service unavailable.')
  res.writeHead(upstream.status).end(Buffer.from(await upstream.arrayBuffer()))
}

export function invitationPage(req: IncomingMessage, res: ServerResponse, port: number, weekly = false, live = false) {
  const path = req.url ?? ''
  const page = live ? path === '/live' || path === '/art/dawn.webp' || /^\/icon\.svg\?icon\.[a-z0-9_-]+\.svg$/.test(path) : (weekly && path === '/dashboard/testnet') ||
    /^\/dashboard\/testnet\/[a-f0-9]{48}$/.test(path)
  if (req.method !== 'GET' || !(page ||
    /^\/_next\/image\?url=%2F_next%2Fstatic%2Fmedia%2Friverside\.[a-z0-9_-]+\.png&w=(384|640|750|828|1080|1200|1920|2048|3840)&q=75$/i.test(path) ||
    /^\/_next\/static\/(?:chunks|media)\/[a-z0-9_~-][a-z0-9_.~-]*\.(?:css|js|woff2)$/i.test(path))) {
    res.writeHead(404).end()
    return
  }
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; form-action 'self'")
  return relay(res, port, path)
}

export async function walletPage(req: IncomingMessage, res: ServerResponse, port: number, origin: string) {
  const path = req.url ?? ''
  if (req.method === 'GET' && ['/', '/client.js', '/base.css', '/wallet.css', '/inter.woff2', '/dm-sans.woff2'].includes(path))
    return relay(res, port, path)
  if (req.method !== 'POST' || !['/pair', '/review', '/decide'].includes(path) || req.headers['x-quorate-wallet'] !== 'v1') {
    res.writeHead(404).end()
    return
  }
  return relay(res, port, path, {
    method: 'POST', body: await body(req, origin, 65536),
    headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-Quorate-Wallet': 'v1', 'Content-Type': 'application/json' },
  })
}
