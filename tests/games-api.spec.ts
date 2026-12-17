import { webOrigin } from './web-origin'
import { DatabaseSync } from 'node:sqlite'
import { expect, test, type APIRequestContext } from '@playwright/test'
import type { GameAction, GameView, NewGame } from '../apps/web/lib/games'
import { execute, initialize } from '../apps/web/server/database'

const offer: NewGame = {
  seed: 'nine',
  total: '72.00',
  startsAt: '2099-12-17T19:00:00.000Z',
  deadline: '2099-12-17T17:00:00.000Z',
  venue: 'Riverside',
}
const api = '/api/games'
const headers = { Origin: webOrigin }

async function submit(client: APIRequestContext, data: NewGame | GameAction, id = '', extra = {}) {
  const response = await client.post(id ? `${api}/${id}` : api, { data, headers: { ...headers, ...extra } })
  expect(response.ok(), await response.text()).toBeTruthy()
  return await response.json() as GameView
}

async function read(client: APIRequestContext, id: string) {
  const response = await client.get(`${api}/${id}`)
  expect(response.ok()).toBeTruthy()
  expect(response.headers()['cache-control']).toContain('no-store')
  return await response.json() as GameView
}

test('a stale captain cannot confirm a different split while the game is still open', async ({ request, page }) => {
  const game = await submit(request, { ...offer, seed: 'eight' })
  const participant = await submit(page.request, { action: 'join', limit: '8.00' }, game.id)
  expect(participant.match).toEqual({ size: 9, share: '8.00' })
  const stale = await request.post(`${api}/${game.id}`, {
    headers: { ...headers, 'If-Match': `"${game.version}"` }, data: { action: 'close' },
  })
  expect(stale.status()).toBe(409)
  expect((await stale.json()).code).toBe('GAME_CHANGED')
  const current = await read(request, game.id)
  expect(current.state).toBe('open')
  expect(current.version).not.toBe(game.version)
  const result = await submit(request, { action: 'close' }, game.id, { 'If-Match': `"${current.version}"` })
  expect(result.state).toBe('booked')
  expect(result.match).toEqual(current.match)
})

test('the deadline releases unmatched holds and requires a fresh quote before a late join', () => {
  const db = initialize(new DatabaseSync(':memory:'))
  let now = Date.parse(offer.deadline) - 1
  function query(actor: string, id?: string, input?: NewGame | GameAction, expected: string | null = null) {
    const result = execute({ actor, id, input, expected, key: null }, db, () => now)
    if (Array.isArray(result)) throw new Error('Expected a single game')
    return result
  }
  try {
    const { id } = query('captain', undefined, { ...offer, seed: 'eight' })
    const other = query('captain', undefined, offer)
    const open = query('ninth', id, { action: 'join', limit: '7.20' })
    expect(open.match).toEqual({ size: 8, share: '9.00' })
    const late = { action: 'join', limit: '8.00' } as const
    now = Date.parse(offer.deadline)
    expect(() => query('ninth', id, late, open.version)).toThrow('The booking changed')
    const closed = query('ninth', id)
    expect(closed.state).toBe('booked')
    expect(closed.count).toBe(8)
    expect(closed.me).toMatchObject({ status: 'released', released: '7.20', paid: '0.00' })
    expect(query('captain', other.id).state).toBe('unfilled')
    const joined = query('ninth', id, late, closed.version)
    expect(joined.me).toMatchObject({ status: 'booked', paid: '8.00' })
    expect(joined.count).toBe(9)
    now = Date.parse(offer.startsAt)
    expect(() => query('tenth', id, late)).toThrow('The invitation has closed')
    expect(query('captain', id).count).toBe(9)
  } finally {
    db.close()
  }
})

test('one link gives the captain control and each player a private receipt', async ({ request, page }) => {
  const player = page.request
  const game = await submit(request, offer)
  expect(game.captain).toBe(true)
  expect(game.count).toBe(9)
  expect(game.match).toBeNull()
  expect((await read(player, game.id)).captain).toBe(false)
  expect(await (await player.get(api)).json()).toEqual([])
  const url = `${api}/${game.id}`
  for (const action of ['close', 'refund', 'cancel']) {
    expect((await player.post(url, { data: { action }, headers })).status()).toBe(403)
  }
  const joined = await submit(player, { action: 'join', limit: '8.00' }, game.id)
  expect(joined.match).toEqual({ size: 10, share: '7.20' })
  expect(joined.me?.held).toBe('8.00')
  const edited = await submit(player, { action: 'join', limit: '9.00' }, game.id)
  expect(edited.count).toBe(10)
  expect(edited.me?.held).toBe('9.00')
  expect((await submit(player, { action: 'leave' }, game.id)).me).toBeNull()
  expect(await (await player.get(api)).json()).toEqual([])
  await submit(player, { action: 'join', limit: '8.00' }, game.id)
  const closed = await submit(request, { action: 'close' }, game.id)
  expect(closed.state).toBe('booked')
  expect(closed.ledger.collected).toBe('72.00')
  expect(closed.me).toBeNull()
  expect(closed).not.toHaveProperty('players')
  expect(closed).not.toHaveProperty('owner')
  const receipt = await read(player, game.id)
  expect(receipt.me).toEqual({
    status: 'booked', limit: '8.00', held: '0.00', released: '0.80', paid: '7.20', owed: '0.00', received: '0.00',
  })
  expect(await (await player.get(api)).json()).toEqual([receipt])
})

test('a missed split and a cancelled pitch release every hold', async ({ request }) => {
  for (const action of ['close', 'cancel'] as const) {
    const { id } = await submit(request, { ...offer, seed: 'empty', total: '108.00' })
    await submit(request, { action: 'join', limit: '10.80' }, id)
    const result = await submit(request, { action }, id)
    expect(result.state).toBe(action === 'cancel' ? 'cancelled' : 'unfilled')
    expect(result.ledger.collected).toBe('0.00')
    expect(result.me).toMatchObject({ status: 'released', released: '10.80', held: '0.00', paid: '0.00' })
    const rejected = await request.post(`${api}/${id}`, { headers, data: { action: 'join', limit: '10.80' } })
    expect(rejected.status()).toBe(409)
  }
})

test('late places reprice the pitch, refunds are personal and replaying receipt is safe', async ({ request, playwright }) => {
  const guests = await Promise.all(Array.from({ length: 9 }, () => playwright.request.newContext({ baseURL: headers.Origin })))
  try {
    const { id } = await submit(request, { ...offer, seed: 'empty' })
    const roster = [request, ...guests.slice(0, 7)]
    await Promise.all(roster.map(client => submit(client, { action: 'join', limit: '9.00' }, id)))
    const closed = await submit(request, { action: 'close' }, id)
    expect(closed.match).toEqual({ size: 8, share: '9.00' })
    const late = { action: 'join', limit: '8.00' } as const
    const url = `${api}/${id}`
    const stale = await guests[7].post(url, { headers: { ...headers, 'If-Match': '"open"' }, data: late })
    expect(stale.status()).toBe(409)
    const low = await guests[7].post(url, { headers, data: { ...late, limit: '7.20' } })
    expect(low.status()).toBe(409)
    const ninth = await submit(guests[7], late, id, { 'If-Match': '"booked"' })
    expect(ninth.me?.paid).toBe('8.00')
    expect(ninth.ledger).toEqual({ collected: '80.00', owed: '8.00', refunded: '0.00' })
    const credit = await submit(guests[0], { action: 'receive' }, id)
    expect(credit.me?.received).toBe('1.00')
    const replay = await submit(guests[0], { action: 'receive' }, id)
    expect(replay).toEqual(credit)
    const tenth = await submit(guests[8], late, id)
    expect(tenth.me?.released).toBe('0.80')
    expect(tenth.ledger).toEqual({ collected: '87.20', owed: '14.20', refunded: '1.00' })
    expect((await read(guests[0], id)).me).toMatchObject({ owed: '0.80', received: '1.00' })
    expect((await read(guests[1], id)).me).toMatchObject({ owed: '1.80', received: '0.00' })
    const after = await submit(request, { action: 'refund' }, id)
    expect(after.ledger).toEqual({ collected: '87.20', owed: '0.00', refunded: '15.20' })
    expect((await read(guests[7], id)).me).toMatchObject({ owed: '0.00', received: '0.80' })
    expect(await submit(request, { action: 'refund' }, id)).toEqual(after)
  } finally {
    await Promise.all(guests.map(guest => guest.dispose()))
  }
})

test('retries are safe, invalid requests are rejected and two players cannot claim one place', async ({ request, page, context }) => {
  await request.get(api)
  const key = { 'Idempotency-Key': 'publish-game' }
  const { id } = await submit(request, offer, '', key)
  expect((await submit(request, offer, '', key)).id).toBe(id)
  expect((await request.post(api, { data: { ...offer, total: '144.00' }, headers: { ...headers, ...key } })).status()).toBe(409)
  expect((await request.post(api, { data: offer, headers: { Origin: 'https://example.com' } })).status()).toBe(403)
  for (const data of [
    { total: '1.01' }, { venue: ' ' }, { venue: 'a'.repeat(4097) }, { seed: 'invalid' },
    { deadline: offer.startsAt }, { deadline: '2099-02-30T15:00Z' }, { startsAt: 'invalid' },
  ]) {
    expect((await request.post(api, { data: { ...offer, ...data }, headers })).status()).toBe(400)
  }
  expect((await request.get(`${api}/missing`)).status()).toBe(404)
  await page.request.get(api)
  expect((await context.cookies()).some(cookie => cookie.httpOnly)).toBe(true)
  const url = `${api}/${id}`
  const responses = await Promise.all([request, page.request].map(client =>
    client.post(url, { headers, data: { action: 'join', limit: '7.20' } })))
  expect(responses.map(response => response.status()).sort()).toEqual([200, 409])
  expect((await read(request, id)).count).toBe(10)
})
