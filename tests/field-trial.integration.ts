import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { totals } from '../apps/web/lib/report.ts'
import type { Command } from '../apps/web/lib/testnet.ts'
import { verifySecret } from '../apps/web/server/fiber/invoice.ts'
import { GameChanged, Problem } from '../apps/web/server/payments/booking.ts'
import { digest, players, type Profile } from '../apps/web/server/payments/config.ts'
import type { FiberPort, Transfer } from '../apps/web/server/payments/port.ts'
import { tick } from '../apps/web/server/payments/store.ts'
import { access, deviceCookieName, playerInviteCode, teamCookieName } from '../apps/web/server/phone/access.ts'
import { deskAccess } from '../apps/web/server/phone/desk-access.ts'
import { unpack } from '../apps/web/server/signer/request.ts'
import { db, reconnect } from './temporary-db.ts'
import { profile, wallets } from './wallet-fixture.ts'

// Simulated wallets and local staff decisions, with no network or live credentials.
function network(t: TestContext, p: Profile) {
  const w = wallets()
  const token = digest('mock-device')
  const gateway = 'http://127.0.0.1:19001'
  Object.assign(p.nodes.P10, { url: gateway, token })
  let offered: Transfer | undefined
  let decision = 'pending'
  let refundSecret = ''
  let refundSends = 0
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, `${gateway}/decision/${offered?.hash}`)
    assert.deepEqual(init.headers, { Authorization: `Bearer ${token}` })
    return Response.json({ status: decision })
  })
  const port: FiberPort = {
    ...w.port,
    async offer(transfer) {
      assert.equal(transfer.from, 'P10')
      assert(!offered)
      offered = transfer
      return `fibt${transfer.amount}1mock`
    },
    async invoice(transfer, secret) {
      if (transfer.to === 'P10') {
        assert(secret)
        verifySecret(secret, transfer)
        refundSecret = secret
      } else assert.equal(secret, undefined)
      return w.port.invoice(transfer)
    },
    async send(transfer, invoice) {
      assert.notEqual(transfer.from, 'P10')
      if (transfer.to === 'P10') refundSends++
      await w.port.send(transfer, invoice)
      if (transfer.to === 'P10') {
        // An immediate invoice settles on the device. Its reply never arrives.
        await w.port.settle(transfer, refundSecret)
        throw new Error('Device went offline after receiving payment')
      }
    },
  }
  async function approve(link: string, id: string) {
    const url = new URL(link)
    assert.equal(url.origin, p.walletOrigin)
    const { transfer, request } = unpack(url.origin, token, url.hash.slice(1), p.nodes.V.key)
    assert.deepEqual(transfer, offered)
    assert.equal(request.game, id)
    assert.equal(request.slot.inventory?.practice, false)
    assert.equal(request.limit, '7.20')
    assert.equal(transfer.amount, 720_000_000n)
    await w.port.send(transfer, `test-only/${transfer.hash}`)
    decision = 'approved'
  }
  return { ...w, port, approve, refundSends: () => refundSends }
}

async function staff(p: Profile) {
  const api = deskAccess(db, p, 'https://trial.invalid:8445')
  async function enter(actor: string) {
    const { setCookie } = await api(null, '', { action: 'login', code: `code-${actor}` })
    assert(setCookie)
    return async (id: string | null, input?: Command) => {
      const { view } = await api(id, setCookie, input, actor)
      assert.equal(view.actor, actor)
      return view
    }
  }
  return { venue: await enter('V'), captain: await enter('P01') }
}

async function phone(p: Profile, id: string, actor: string) {
  const origin = actor === 'P10' ? undefined : 'https://trial.invalid:8757'
  const cookie = actor === 'P10' ? deviceCookieName : teamCookieName
  const code = actor === 'P10' ? 'code-P10' : playerInviteCode(p, id, actor)
  const { setCookie } = await access(db, [p], id, '', { action: 'login', code }, undefined, origin)
  assert(setCookie)
  assert(setCookie.startsWith(`${cookie}=`))
  const token = setCookie.slice(cookie.length + 1).split(';')[0]
  return async (command?: Command) => {
    const { view } = await access(db, [p], id, token, command, actor, origin)
    assert.equal(view.actor, actor)
    assert.equal(view.wallet, actor === 'P10' ? 'interactive' : 'prepared')
    assert.equal(view.report, undefined)
    assert.deepEqual(view.games, [])
    const game = view.game
    assert(game)
    assert.equal(game.id, id)
    assert.equal(game.inventory?.calendarReference, undefined)
    assert.equal(game.inventory?.review?.request, undefined)
    assert.equal(game.practiceLineup, undefined)
    if (actor !== 'P10') assert.equal(game.walletRequest, undefined)
    return game
  }
}

test('ten phone sessions book an operator slot and recover all refunds after a lost device reply', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const fixture = profile()
  const p = {
    ...fixture, operatorDesk: true, slot: null, device: true,
    phoneOrigin: 'https://trial.invalid:8443', walletOrigin: 'https://trial.invalid:8444',
  }
  const w = network(t, p)
  await db`INSERT INTO q_workers VALUES(${p.pool},now(),true)`
  const { venue, captain } = await staff(p)
  const { deadline, startsAt } = fixture.slot
  const { offer } = await venue(null, {
    action: 'offer', venue: 'Local trial', resource: 'Field one', timeZone: 'Africa/Lagos', deadline, startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  })
  assert(offer)
  const { game } = await captain(null, { action: 'publish', offer })
  assert(game)
  const { id } = game
  const drain = async () => {
    for (let i = 0; i < 150; i++) if (!await tick(db, p, w.port, id)) return
    assert.fail('Test worker did not reach a resting state.')
  }
  assert.equal(game.canJoin, false)
  assert.equal(game.inventory?.practice, false)
  const hold = 'Mock-hold-01'
  const { game: granted } = await venue(id, {
    action: 'grant', id, version: game.version, calendarReference: hold, attested: true,
  })
  assert(granted)
  const phones = await Promise.all(players.map(actor => phone(p, id, actor)))
  const device = phones[9]
  const join = (i: number, version: number) =>
    phones[i]({ action: 'join', id, version, limit: i < 7 ? '9.00' : '7.20' })
  // All players initially see the same version. Stale approvals must not pay.
  const race = await Promise.allSettled(phones.map((_, i) => join(i, granted.version)))
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
  for (const [i, result] of race.entries()) {
    if (result.status === 'fulfilled') continue
    assert(result.reason instanceof GameChanged)
    const refreshed = await phones[i]()
    assert.equal(refreshed.limit, null)
    assert.equal(refreshed.canJoin, true)
    await join(i, refreshed.version)
  }
  await drain()
  const pending = await device()
  assert.equal(pending.count, 9)
  assert.equal(pending.held, '0.00')
  assert.equal(w.holds.size, 23)
  assert.equal(w.paid.size, 0)
  assert(pending.walletRequest)
  await w.approve(pending.walletRequest.url, id)
  t.mock.timers.tick(1500)
  await drain()
  const ready = await device()
  assert.equal(ready.held, '7.20')
  assert.equal(ready.count, 10)
  assert.equal(ready.price, '7.20')
  const close = { action: 'close', id, version: ready.version } as const
  await assert.rejects(phones[0](close), Problem)
  await captain(id, close)
  await drain()
  assert.equal(w.paid.size, 10)
  assert.equal(w.released.size, 14)
  const funded = await device()
  assert.equal(funded.totals.paid, '72.00')
  assert.equal(funded.admission, undefined)
  const { game: review } = await venue(id, { action: 'confirm', id, version: funded.version })
  const request = review?.inventory?.review?.request
  assert(review && request)
  const booking = 'Mock-booking-01'
  const decision: Command = {
    action: 'confirm', id, version: review.version, calendar: { request, hold, booking, attested: true },
  }
  const booked = await venue(id, decision)
  assert(booked.game && booked.report)
  assert.equal(booked.report.bookings[0].calendar, 'Venue')
  assert.equal(totals(booked.report.bookings).net, 7_200_000_000n)
  assert.equal((await venue(id, decision)).game?.version, booked.game.version)
  const passes = new Set<string>()
  for (const [i, session] of phones.entries()) {
    const receipt = await session()
    assert.equal(receipt.reference, booking)
    assert.equal(receipt.paid, '7.20')
    assert.equal(receipt.released, i < 7 ? '1.80' : '0.00')
    assert(receipt.admission?.role === 'player' && receipt.admission.pass)
    assert.equal(receipt.admission.player, players[i])
    passes.add(receipt.admission.pass.code)
  }
  assert.equal(passes.size, 10)
  const cancelled = await venue(id, { action: 'cancel', id, version: booked.game.version })
  assert.equal(cancelled.game?.inventory?.status, 'cancelled')
  assert.deepEqual(cancelled.game?.totals, { paid: '72.00', received: '0.00', owed: '72.00' })
  await assert.rejects(venue(id, {
    action: 'attendance', game: id, request: { method: 'scan', code: [...passes][0] },
  }), Problem)
  for (const session of phones.slice(0, 9)) {
    const due = await session()
    assert.equal(due.admission, undefined)
    assert.equal(due.owed, '7.20')
    await session({ action: 'claim', id, version: due.version })
  }
  await drain()
  const due = await device()
  assert.deepEqual(due.totals, { paid: '72.00', received: '64.80', owed: '7.20' })
  assert(due.canClaim)
  const claim = { action: 'claim', id, version: due.version } as const
  await device(claim)
  await drain()
  const checking = await device()
  assert.equal(checking.received, '0.00')
  assert.equal(checking.owed, '7.20')
  assert.equal(checking.canClaim, false)
  const outstanding = (await venue(id)).report
  assert(outstanding && !outstanding.incomplete)
  assert.equal(totals(outstanding.bookings).due, 720_000_000n)
  assert.equal(w.refundSends(), 1)
  await reconnect()
  const reopened = await phone(p, id, 'P10')
  await assert.rejects(reopened(claim), GameChanged)
  await assert.rejects(reopened({ ...claim, version: checking.version }), Problem)
  t.mock.timers.tick(5001)
  await drain()
  const final = await reopened()
  assert.equal(final.received, '7.20')
  assert.equal(final.canClaim, false)
  assert.deepEqual(final.totals, { paid: '72.00', received: '72.00', owed: '0.00' })
  assert.equal(w.refundSends(), 1)
  assert.equal(w.holds.size, 0)
  const { report } = await (await staff(p)).venue(id)
  assert(report && !report.incomplete)
  assert.deepEqual(totals(report.bookings), {
    collected: 7_200_000_000n, released: 1_260_000_000n, returned: 7_200_000_000n,
    fees: 0n, net: 0n, due: 0n, pending: 0n,
  })
  for (const [i, session] of phones.entries()) {
    const receipt = await session()
    assert.equal(receipt.received, '7.20')
    assert.equal(receipt.owed, '0.00')
    assert.equal(receipt.proofs.length, i < 7 ? 4 : 2)
    const refund = receipt.proofs.find(proof => proof.kind === 'compensation')
    assert(refund?.hash && refund.verifiedAt)
    assert.equal(refund.status, 'Received')
    assert.equal(w.paid.get(refund.hash)?.to, players[i])
  }
  const rows = await db`SELECT account,sum(amount) AS net FROM q_postings WHERE game=${id} GROUP BY account`
  assert.equal(rows.length, 11)
  assert(rows.every(row => row.net === '0'))
  const payments = await db`SELECT hash,payer,recipient,principal FROM q_payments WHERE game=${id}`
  assert.equal(payments.length, 20)
  assert.equal(w.paid.size, 20)
  for (const row of payments) assert.deepEqual(w.paid.get(row.hash), {
    from: row.payer, to: row.recipient, amount: BigInt(row.principal), hash: row.hash,
  })
})
