import { type NextRequest, NextResponse } from 'next/server'
import { execute, session } from './database'
import { GameError, invalid } from './inputs'

const cookie = 'quorate-guest'
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const maxBytes = 4096

async function readBody(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const bytes = new Uint8Array(maxBytes)
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) return bytes.subarray(0, length)
    if (length + value.length > maxBytes) {
      await reader.cancel()
      throw invalid()
    }
    bytes.set(value, length)
    length += value.length
  }
}

async function readInput(request: NextRequest): Promise<Record<string, unknown>> {
  const origin = request.headers.get('origin')
  if (origin !== `${request.nextUrl.protocol}//${request.headers.get('host')}`) {
    throw new GameError(403, 'ORIGIN', 'Open this game on Quorate and try again.')
  }
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw invalid()
  if (!request.body || Number(request.headers.get('content-length')) > maxBytes) throw invalid()
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBody(request.body)))
  } catch {
    throw invalid()
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw invalid()
  return data as Record<string, unknown>
}

export async function gamesApi(request: NextRequest, id?: string) {
  try {
    const raw = request.cookies.get(cookie)?.value
    const { secret, actor } = session(raw)
    const input = request.method === 'POST' ? await readInput(request) : undefined
    const key = request.headers.get('idempotency-key')
    if (key !== null && !/^[\w.:-]{1,128}$/.test(key)) throw invalid()
    const expected = request.headers.get('if-match')
    const data = execute({ id, actor, input, key, expected })
    const response = NextResponse.json(data, { headers })
    if (secret !== raw) {
      response.cookies.set(cookie, secret, {
        httpOnly: true, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:',
        path: '/api/games', maxAge: 60 * 60 * 24 * 365,
      })
    }
    return response
  } catch (error) {
    const failure = error instanceof GameError
      ? error
      : new GameError(503, 'GAMES_UNAVAILABLE', 'The game service is unavailable. Please try again.')
    return NextResponse.json({ error: failure.message, code: failure.code }, { status: failure.status, headers })
  }
}
