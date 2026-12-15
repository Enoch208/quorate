import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { ownerHandler, type OwnerStatus } from '../apps/web/server/pilot/owner.ts'

const origin = 'https://pilot.invalid:8660'
const cfg = { origin, bind: '100.64.0.1', code: randomBytes(16).toString('hex'), key: '', certificate: '' }
const fresh = () => randomBytes(16).toString('hex')
const key = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey
  .export({ type: 'spki', format: 'der' }).toString('base64url')

function fixture() {
  const calls: string[] = []
  const state: OwnerStatus = {
    device: 'awaiting-pairing', wallet: `https://pilot.invalid:8440/#pair=${fresh()}`,
    weekly: 'https://pilot.invalid:8443/dashboard/testnet', weeklyCode: fresh(),
    playerCodes: { P02: fresh(), P11: fresh(), V: fresh() }, canActivate: true,
  }
  const actions = {
    status: async () => ({ ...state, extra: cfg.code }),
    activate: async (value: string) => { calls.push(value) },
    team: async (mode: 'BOOK' | 'CANCEL') => { calls.push(mode) },
  }
  const handler = ownerHandler(cfg, actions)
  async function request(data: unknown, headers: Record<string, string> = {}, path = '/owner-session/8660/') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      headers: { host: 'pilot.invalid:8660', origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers },
      url: path, method: data === null ? 'GET' : 'POST', socket: { remoteAddress: '100.64.0.2' },
    })
    const result = { code: 0, headers: {} as Record<string, string>, body: '' }
    const res = {
      setHeader(name: string, value: string) { result.headers[name] = value },
      writeHead(status: number) { result.code = status; return this },
      end(value: string | Buffer) { result.body = value.toString() },
    }
    await handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)
    return result
  }
  async function login() {
    const res = await request({ action: 'login', code: cfg.code })
    assert.equal(res.code, 200)
    const [cookie] = res.headers['Set-Cookie'].split(';')
    const proof = JSON.parse(res.body).proof
    const send = (action: string, fields = {}) => request({ action, proof, ...fields }, { cookie })
    const status = async () => {
      const result = await send('status')
      assert.equal(result.code, 200)
      return JSON.parse(result.body)
    }
    return { cookie, proof, send, status, res }
  }
  return { state, actions, calls, request, login }
}

test('owner control enforces private IPv4, HTTPS, host, request origin, rate limit and no-store policy', async () => {
  const { request, actions } = fixture()
  for (const invalid of [{ bind: '0.0.0.0' }, { bind: '100.65.1.256' }, { origin: 'http://pilot.invalid' }, { code: 'abc' }]) {
    assert.throws(() => ownerHandler({ ...cfg, ...invalid }, actions))
  }
  const page = await request(null, {}, '/')
  assert.equal(page.code, 200)
  assert(!page.body.includes(cfg.code) && !page.body.includes('#pair='))
  assert.match(page.headers['Cache-Control'], /no-store/)
  assert.match(page.headers['Content-Security-Policy'], /frame-ancestors 'none'/)
  const input = { action: 'login', code: cfg.code }
  for (const [name, value] of [['host', 'pilot.invalid:8440'], ['origin', 'https://pilot.invalid:8440'],
    ['sec-fetch-site', 'same-site'], ['content-type', 'text/plain'], ['x-forwarded-for', '100.64.0.2']]) {
    assert.equal((await request(input, { [name]: value })).code, 403)
  }
  assert.equal((await request(input, {}, '/owner-session/8660/?code=wrong')).code, 403)
  assert.equal((await request(null)).code, 403)
  for (let i = 0; i < 6; i++) assert.equal((await request({ ...input, code: fresh() })).code, 403)
  assert.equal((await request(input)).code, 429)
})

test('status requires the cookie and the origin-specific proof, returns approved fields and expires on logout', async () => {
  const { request, login, state } = fixture()
  const { cookie, proof, send, status, res } = await login()
  assert.match(res.headers['Set-Cookie'], /Path=\/owner-session\/8660\/; HttpOnly; Secure; SameSite=Strict/)
  assert.equal((await request({ action: 'status', proof })).code, 403)
  assert.equal((await request({ action: 'status' }, { cookie })).code, 403)
  const data = await status()
  assert.equal(data.wallet, state.wallet)
  assert.deepEqual(Object.keys(data.playerCodes), ['P02', 'P11'])
  assert(!JSON.stringify(data).includes(cfg.code))
  assert.equal(data.total, '72.00')
  assert.equal(data.share, '7.20')
  state.wallet = 'https://other.invalid:8440/'
  assert.equal((await send('status')).code, 503)
  assert.equal((await send('logout')).code, 200)
  assert.equal((await send('status')).code, 403)
})

test('registration accepts a P-256 public key only with current review and cannot be replayed', async () => {
  const { login, state, calls } = fixture()
  const { send, status } = await login()
  const publicKey = key()
  const { review } = await status()
  assert.equal((await send('activate', { publicKey: fresh(), review })).code, 422)
  assert.equal((await send('activate', { publicKey, review })).code, 200)
  assert.equal((await send('activate', { publicKey, review })).code, 409)
  state.canActivate = false
  assert.equal((await send('activate', { publicKey, review: (await status()).review })).code, 409)
  assert.deepEqual(calls, [publicKey])
})

test('team actions require exact confirmation, current fixture and single use, including on lost responses', async () => {
  const { login, actions, state, calls } = fixture()
  Object.assign(state, { canBook: true, canActivate: false, game: fresh() })
  const { send, status } = await login()
  const book = { mode: 'BOOK', confirmation: 'BOOK', review: (await status()).review }
  assert.equal((await send('team', { ...book, confirmation: 'book' })).code, 403)
  state.game = fresh()
  assert.equal((await send('team', book)).code, 409)
  assert.equal(calls.length, 0)
  book.review = (await status()).review
  const results = await Promise.all([send('team', book), send('team', book)])
  assert.deepEqual(results.map(r => r.code).sort(), [200, 409])
  Object.assign(state, { canBook: false, canCancel: true })
  actions.team = async mode => { calls.push(mode); throw new Error(cfg.code) }
  const cancel = { mode: 'CANCEL', confirmation: 'CANCEL', review: (await status()).review }
  const unknown = await send('team', cancel)
  assert.equal(unknown.code, 503)
  assert(!unknown.body.includes(cfg.code))
  assert.equal((await send('team', cancel)).code, 409)
  assert.deepEqual(calls, ['BOOK', 'CANCEL'])
})

test('the action review and owner session expire separately', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { login, calls } = fixture()
  const { send, status } = await login()
  const { review } = await status()
  t.mock.timers.tick(180_000)
  assert.equal((await send('activate', { publicKey: key(), review })).code, 409)
  assert.equal((await send('status')).code, 200)
  t.mock.timers.tick(1_620_000)
  assert.equal((await send('status')).code, 403)
  assert.equal(calls.length, 0)
})
