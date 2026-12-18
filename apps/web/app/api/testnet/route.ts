import { type NextRequest, NextResponse } from 'next/server'
import type { Command } from '../../../lib/testnet'
import { Problem } from '../../../server/payments/booking'
import { identify, login, readProfile, switchRole } from '../../../server/payments/config'
import { disconnected, service } from '../../../server/payments/service'
import { connect, type DB } from '../../../server/payments/store'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
let database: { url: string; db: DB } | undefined

async function body(request: NextRequest): Promise<Command> {
  if (
    request.headers.get('origin') !== `${request.nextUrl.protocol}//${request.headers.get('host')}` ||
    request.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
    !request.body ||
    Number(request.headers.get('content-length')) > 2048
  )
    throw new Problem('Submit this request from Quorate.')
  const reader = request.body.getReader()
  const chunks = []
  let bytes = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 2048) throw new Problem('Request too large.')
    chunks.push(value)
  }
  const input = JSON.parse(Buffer.concat(chunks).toString())
  if (!input || typeof input !== 'object' || typeof input.action !== 'string')
    throw new Problem('Choose a booking action.')
  const fields = requestFields(input.action)
  if (input.action === 'confirm' && 'calendar' in input) fields.push('calendar')
  if ((input.action === 'join' || input.action === 'acceptReplacement') && 'weeklyVersion' in input) {
    if (!Number.isSafeInteger(input.weeklyVersion) || input.weeklyVersion < 1) throw new Problem('Review the weekly limit.')
    fields.push('weeklyVersion')
  }
  if (Object.keys(input).length !== fields.length + 1 || !fields.every(f => f in input))
    throw new Problem('Check the request details.')
  return input
}

function requestFields(action: string) {
  if (action === 'practiceLineup') return ['game', 'version', 'approval', 'accepted']
  if (action === 'combine') return ['game', 'version', 'operation']
  if (action === 'inbox') return ['game', 'operation', 'message']
  if (action === 'support') return ['game', 'version', 'request']
  if (action === 'weekly') return ['operation', 'version', 'data']
  if (action === 'attendance') return ['game', 'request']
  if (action === 'offer') return ['venue', 'resource', 'timeZone', 'startsAt', 'endsAt', 'deadline']
  if (action === 'reduce') return ['offer', 'floor', 'effectiveAt', 'attested']
  if (action === 'publish') return ['offer']
  if (action === 'login') return ['code']
  if (action === 'switch') return ['role']
  if (action === 'create' || action === 'logout') return []
  if (action === 'grant') return ['id', 'version', 'calendarReference', 'attested']
  if (action === 'join' || action === 'acceptReplacement') return ['id', 'version', 'limit']
  return ['id', 'version']
}

async function respond(request: NextRequest) {
  const post = request.method === 'POST'
  try {
    let input = post ? await body(request) : undefined
    if (process.env.QUORATE_ENABLE_TESTNET !== '1' || !process.env.QUORATE_FIBER_CONFIG) {
      const reason = 'Live Fiber payments are switched off for this workspace.'
      return NextResponse.json(post ? { error: reason } : disconnected(reason), { headers, status: post ? 503 : 200 })
    }
    const p = readProfile()
    if (p.independent) throw new Problem('Use your invitation or the private venue desk.')
    const cookie = p.device
      ? p.operatorDesk ? 'quorate-device-operator' : 'quorate-device'
      : p.operatorDesk ? 'quorate-operator' : 'quorate-testnet'
    const local = /^127\.0\.0\.1:\d{4,5}$/.test(request.headers.get('host') ?? '') &&
      !request.headers.has('forwarded') && !request.headers.get('x-forwarded-for')?.split(',').some(ip => ip.trim() !== '127.0.0.1')
    let token = request.cookies.get(cookie)?.value ?? ''
    const sessionChange = input?.action === 'login' || input?.action === 'logout' || input?.action === 'switch'
    if (input?.action === 'login') {
      token = typeof input.code === 'string' && input.code.length <= 128 ? (login(p, input.code.trim(), local) ?? '') : ''
      if (!token) throw new Problem('Check your test wallet access code.')
    } else if (input?.action === 'switch') {
      const current = identify(p, token, local)
      if (!current || current !== request.headers.get('x-quorate-actor')) throw new Problem('Refresh before switching roles.')
      token = switchRole(p, token, input.role, local) ?? ''
      if (!token) throw new Problem('Role switching requires a local practice session.')
    } else if (input?.action === 'logout') token = ''
    if (sessionChange) input = undefined
    const actor = identify(p, token, local)
    if (input?.action === 'weekly' && p.standing && actor === p.standing.actor &&
      request.headers.get('origin') !== p.standing.origin) throw new Problem('Use your enrolled browser origin.')
    if (input && (!actor || request.headers.get('x-quorate-actor') !== actor)) {
      throw new Problem('Your connected wallet changed. Refresh and review your booking.')
    }
    if (!database || database.url !== p.database) database = { url: p.database, db: connect(p.database) }
    const desk = local && actor === 'P01' && token.endsWith('.practice') ? token : ''
    const data = await service(database.db, p, actor, request.nextUrl.searchParams.get('id'), input, desk)
    if (actor && token.endsWith('.practice')) data.practiceDesk = true
    const response = NextResponse.json(data, { headers })
    if (sessionChange)
      response.cookies.set(cookie, token, {
        path: '/api/testnet',
        httpOnly: true,
        secure: request.nextUrl.protocol === 'https:',
        sameSite: 'strict',
        maxAge: token ? 43200 : 0,
      })
    return response
  } catch (err) {
    if (err instanceof Problem || err instanceof SyntaxError) {
      return NextResponse.json(
        { error: err instanceof Problem ? err.message : 'Check your request.' },
        { headers, status: 409 },
      )
    }
    return NextResponse.json(
      { error: 'The testnet service is unavailable. Refresh to check your last request.' },
      { headers, status: 503 },
    )
  }
}
export { respond as GET, respond as POST }
