import { verify } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { display, football } from '@quorate/domain'
import { digest, players } from '../payments/config.ts'
import {
  authorise, canary, type Context, fingerprint, now, Refusal, requireSafe, revisionKey,
} from './authority.ts'
import { sweep } from './worker.ts'

export const share = football[0].share
export const controlled = share * 9n

export function mixedGrant(ctx: Context) {
  const m = authorise(ctx)
  const { p } = ctx
  requireSafe(m.independent === 'P10' && !m.rehearsal && m.scenarios.length === 1 && m.scenarios[0] === 'A' &&
    !p.practiceDigest && p.walletOrigin && p.slot && !p.slot.reduction && p.inventory?.practice &&
    isDeepStrictEqual(p.inventory, p.slot.inventory) && Date.parse(p.slot.startsAt) >= Date.parse(p.slot.deadline) + 180_000,
  'F29_DEDICATED_PROFILE_REQUIRED')
  return m
}

export function terms(ctx: Context) {
  const m = mixedGrant(ctx)
  const roster = m.channels.map(({actor,key},index) => ({
    actor,key,limit:display(index < 7 ? football[2].share : share),
  }))
  return {
    version:1, purpose:'F29-one-practice-booking', grant:revisionKey(ctx), slot:ctx.p.slot,
    venue:m.venue, roster, controlledHold:display(7n * football[2].share + 2n * share),
    independent:{ actor:'P10', key:ctx.p.nodes.P10.key, approval:'separate', share:display(share) },
    actions:['reserve-practice-slot','join-nine','close-at-ten','confirm-practice-booking'],
    maxFee:'0', controlledMaintenance:display(controlled),
  }
}

export type Ticket = { terms:ReturnType<typeof terms>; signature:string }
export const bookingBytes = (input: Ticket['terms']) => 'quorate-mixed-booking-v1\n' + JSON.stringify(input)

export function checkTicket(ctx: Context, ticket: Ticket) {
  const expected = terms(ctx)
  requireSafe(ticket && isDeepStrictEqual(ticket.terms,expected) && typeof ticket.signature === 'string' &&
    verify(null,Buffer.from(bookingBytes(ticket.terms)),ctx.operator,Buffer.from(ticket.signature,'base64')),
  'F29_BOOKING_APPROVAL_REQUIRED')
  return 'F29-' + digest(bookingBytes(expected))
}

export type Negatives = Record<'destination'|'chain'|'stale',Context['grant']>

export async function negative(ctx: Context, cases: Negatives) {
  const original = authorise(ctx)
  await canary(ctx)
  const results = []
  for (const name of ['destination','chain','stale'] as const) {
    const grant = cases?.[name]
    requireSafe(grant?.manifest && typeof grant.signature === 'string','F29_INVALID_TRIAL')
    const copy = structuredClone(original)
    if (name === 'destination') {
      const key = grant.manifest.channels?.[0]?.key
      requireSafe(/^0[23][a-f0-9]{64}$/.test(key) && key !== original.venue &&
        !original.channels.some(c => c.key === key), 'F29_DESTINATION_MUST_BE_EXTERNAL')
      copy.channels[0].key = key
    } else if (name === 'chain') {
      copy.chain = '0x' + '0'.repeat(64)
    } else {
      const {validFrom,validUntil} = grant.manifest
      requireSafe(Number.isSafeInteger(validFrom) && Number.isSafeInteger(validUntil) &&
        validFrom < validUntil && validUntil < now(ctx),'F29_TRIAL_NOT_STALE')
      Object.assign(copy,{validFrom,validUntil})
    }
    requireSafe(isDeepStrictEqual(copy,grant.manifest),'F29_TRIAL_CHANGED_MULTIPLE_FIELDS')
    const required = name === 'destination' ? 'INVALID_CHANNEL' : 'INACTIVE_GRANT'
    let accesses = 0
    const blocked = ():never => { accesses++; throw new Refusal('F29_TRIAL_TOUCHED_IO') }
    const trial: Context = {
      ...ctx, grant,
      db:new Proxy(ctx.db,{apply:blocked,get:blocked}),
      port:new Proxy(ctx.port,{get:blocked}),
    }
    let refusal = ''
    try { await sweep(trial) }
    catch (e) { if (e instanceof Refusal) refusal = e.message; else throw e }
    requireSafe(refusal === required && accesses === 0,'F29_TRIAL_NOT_REJECTED')
    results.push({ trial:name, refusal, grant:revisionKey(trial), databaseOrWalletCalls:accesses })
  }
  return { status:'refused-before-dispatch', grant:revisionKey(ctx), operator:fingerprint(ctx), results }
}

export async function independentPosition(ctx: Context) {
  const m = mixedGrant(ctx)
  const { sender,receiver,channelId,outpoint } = await ctx.port.snapshot('P10','V')
  requireSafe(sender.local === receiver.remote && receiver.local === sender.remote &&
    !sender.received && !receiver.received && !sender.offered && !receiver.offered &&
    !m.channels.some(c => c.channel === channelId || c.outpoint === outpoint) &&
    !players.slice(0,9).some(id => ctx.p.nodes[id].key === ctx.p.nodes.P10.key),'F29_INDEPENDENT_CHANNEL')
  return { channelId,outpoint,outbound:String(sender.local),reverse:String(receiver.local) }
}
