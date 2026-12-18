import type { AdmissionResult } from '../../lib/admission.ts'
import { admissionView, checkIn } from './admission.ts'
import { changeInbox, inboxView } from './inbox.ts'
import { changeSupport, supportView } from './support.ts'
import { changeWeekly, weeklyView } from './weekly.ts'
import { changeCombine, decorateCombine } from './combine.ts'
import type { Command, TestnetView } from '../../lib/testnet.ts'
import { command, createGame, Problem, render, validId } from './booking.ts'
import { hasSubstitute, type Profile, requiresSignature } from './config.ts'
import { validPrice } from './price.ts'
import { replayedCalendar, verifyCalendar } from './calendar-store.ts'
import { review } from './interactive.ts'
import { checkJudgeCapacity, judgeAccess, judgeStatus } from './judge.ts'
import { lookupOffer, makeOffer, reduceOffer } from './offers.ts'
import { nextPractice } from './practice.ts'
import { prepareLineup, previewLineup } from './practice-lineup.ts'
import { protectClose } from './standing.ts'
import { venueReport } from './report.ts'
import { type DB, load, operating, publish, revise, slotKey } from './store.ts'

export const disconnected = (reason: string): TestnetView => ({
  enabled: false,
  actor: null,
  slot: null,
  canCreate: false,
  reason,
  games: [],
  game: null,
})

export async function service(
  db: DB,
  p: Profile,
  actor: string | null,
  id: string | null,
  input?: Command,
  practiceSession = '',
  judgeSession = '',
): Promise<TestnetView> {
  const online = await operating(db, p.pool)
  const view: TestnetView = {
    enabled: true,
    wallet: requiresSignature(p, actor) ? 'interactive' : 'prepared',
    actor,
    slot: p.operatorDesk || p.practiceDigest ? null : p.slot,
    games: [],
    game: null,
    canCreate: false,
    reason: online ? null : 'The payment worker or its channel checks are unavailable. New payments are paused.',
  }
  if (!actor) {
    if (input) throw new Problem('Connect a prepared test wallet to continue.')
    return view
  }
  if (p.slot?.exactEight && (practiceSession || (input && ![
    'create', 'grant', 'join', 'leave', 'close', 'cancel', 'confirm', 'reject', 'claim', 'attendance', 'inbox', 'support',
  ].includes(input.action)))) throw new Problem('This invitation is for eight players at a fixed price.')
  if (actor === 'P11' && (!hasSubstitute(p) || (input && ![
    'waitForSeat', 'leaveWaitlist', 'acceptReplacement', 'declineReplacement', 'requestReplacement', 'keepPlace', 'claim', 'support', 'inbox',
  ].includes(input.action)))) throw new Problem('Use the substitute wallet only for a replacement or refund.')
  if (p.standing?.actor === actor && input && ['join', 'practiceLineup', 'combine', 'acceptReplacement', 'waitForSeat'].includes(input.action))
    throw new Problem('Use your signed weekly plan for this dedicated test wallet.')
  if (p.practiceDigest && !(p.phoneOrigin && actor === 'P10') && hasSubstitute(p)) view.substitute = true
  if (id && !validId(id)) throw new Problem('Check the testnet invitation link.')
  if (p.phoneOrigin && actor !== 'P10') view.phoneOrigin = p.phoneOrigin
  if (p.phoneOrigin && actor === 'P10' && !id) throw new Problem('Open your phone invitation.')
  const now = Date.now()
  const judge = p.judge ? await judgeStatus(db, p, now) : undefined
  if (judge) judgeAccess(p, actor, judge, judgeSession, practiceSession, id, input, now)
  let attendance: AdmissionResult | undefined
  if (input?.action === 'offer' || input?.action === 'reduce') {
    if (id || !online || !p.operatorDesk || actor !== 'V') throw new Problem('Open the venue dashboard to offer a slot.')
    if (input.action === 'reduce') await reduceOffer(db, p, actor, input)
    else await makeOffer(db, p, actor, input, now)
  }
  let selected = p
  const dynamic = p.operatorDesk || Boolean(p.practiceDigest)
  if (dynamic) {
    view.operatorDesk = p.operatorDesk
    const offer = p.operatorDesk
      ? (actor === 'V' || actor === 'P01') && await lookupOffer(db, p)
      : actor === 'P01' && !(judge && (id || view.reason)) && nextPractice(p, judge?.games ?? await load(db, p), now)
    if (offer) {
      view.slot = offer.slot
      view.offer = offer.id
      if ('reduceAt' in offer && typeof offer.reduceAt === 'string') view.reduceAt = offer.reduceAt
      selected = { ...p, slot: offer.slot, inventory: offer.slot.inventory }
    }
  }
  if (view.slot) {
    const [lease] = judge && input?.action === 'publish' ? [] : await db`SELECT id FROM q_games WHERE slot=${slotKey(selected)}`
    if (lease) delete view.offer
    if (actor === 'V' && p.operatorDesk && view.offer && !p.standing && !view.slot.reduction && !view.reduceAt)
      view.canReduce = online
    view.canCreate = online && actor === 'P01' && !lease && now < Date.parse(view.slot.deadline)
  }
  if (input?.action === 'create' || input?.action === 'publish') {
    if (dynamic ? input.action !== 'publish' || !view.offer || input.offer !== view.offer : input.action !== 'create')
      throw new Problem('The venue offer has changed. Refresh and check the slot before publishing.')
    if (!view.canCreate) throw new Problem('Only the captain can publish an available slot.')
    const g = createGame(selected, actor)
    if (p.judge) {
      await checkJudgeCapacity(p)
      g.judgeSession = judgeSession
    }
    if (!(await publish(db, g, selected, view.offer))) throw new Problem('This slot has already been reserved.')
    delete view.offer
    view.canCreate = false
    id = g.id
  } else if (input?.action === 'practiceLineup') {
    if (!practiceSession || (id && input.game !== id)) throw new Problem('Use the local practice desk for this invitation.')
    id = input.game
    await prepareLineup(db, p, actor, practiceSession, online, input)
  } else if (input?.action === 'combine') {
    if (!validId(input.game) || (id && id !== input.game) || typeof input.operation !== 'string')
      throw new Problem('Check the group invitation before continuing.')
    id = input.game
    await revise(db, p.pool, id, actor, `combine-${input.operation}`, g => changeCombine(g, actor, input, online))
  } else if (input?.action === 'inbox') {
    id = await changeInbox(db, p, actor, id, input)
  } else if (input?.action === 'support') {
    if (!validId(input.game) || (id && id !== input.game)) throw new Problem('Check the booking on your receipt.')
    await changeSupport(db, p, actor, input)
    id = input.game
  } else if (input?.action === 'weekly') {
    id = await changeWeekly(db, p, actor, input, id)
  } else if (input?.action === 'attendance') {
    if (id && id !== input.game) throw new Problem('Check the booking before admitting a player.')
    attendance = await checkIn(db, p, actor, input)
    id = input.game
  } else if (input && input.action !== 'offer' && input.action !== 'reduce') {
    if (!('id' in input) || !validId(input.id) || !Number.isSafeInteger(input.version))
      throw new Problem('Check the game details.')
    id = input.id
    const repeated = input.action === 'confirm' && input.calendar &&
      await replayedCalendar(db, p.pool, id, actor, input.calendar)
    if (!repeated) await revise(db, p.pool, id, actor, input.action, async (g, tx) => {
      if (input.action === 'close') await protectClose(tx, p, g)
      command(p, g, actor, input, online)
      if (p.judge && (input.action !== 'cancel' || actor === 'V')) delete g.guideFailure
    },
      input.action === 'join' || input.action === 'acceptReplacement' ? input.limit : undefined,
      input.action === 'join' || input.action === 'acceptReplacement' ? input.weeklyVersion : undefined)
  }
  const phone = p.phoneOrigin && actor === 'P10'
  const games = judge && !input ? judge.games : await load(db, p, phone && id ? id : undefined)
  if (!p.judge && !p.slot?.exactEight && !games.some(g => g.id === id && g.slot.reduction)) view.weekly = await weeklyView(db, p, actor, games, id, now)
  if (!p.judge && actor === 'V') view.report = await venueReport(db, p, actor, id)
  for (const g of games) {
    if (p.judge && g.judgeSession !== judgeSession) continue
    const groups = g.engine.combine
    const member = groups && !groups.declined && (groups.six.members.includes(actor) || groups.four?.members.includes(actor))
    if (p.judge || actor === 'V' || actor === g.owner || member || g.engine.waitlist?.includes(actor) || g.engine.players.some(player => player.id === actor)) {
      view.games.push({ ...g.slot, id: g.id, state: g.engine.state })
    }
    if (id === g.id) {
      if (!validPrice(p, g)) throw new Problem('The venue price could not be verified. Contact the operator.')
      await verifyCalendar(db, g)
      const game = render(g, actor, Date.now(), online)
      if (p.standing?.actor === actor) {
        game.canJoin = false
        delete game.replacement
        if (game.state === 'open' && !game.limit) game.warning = 'This wallet joins through your signed weekly plan. Review it below.'
      }
      if (practiceSession) game.practiceLineup = await previewLineup(db, p, g, actor, practiceSession, online, Date.now())
      if (p.judge) {
        view.game = game
        continue
      }
      if (!g.engine.exactEight && p.standing?.actor !== actor) decorateCombine(g, actor, game)
      game.admission = await admissionView(db, p, g, actor, attendance)
      game.weeklyCeiling = view.weekly?.ceiling
      game.weeklyVersion = view.weekly?.joinVersion
      if (game.canJoin && view.weekly?.block) {
        game.canJoin = false
        game.warning = view.weekly.block
      }
      view.game = requiresSignature(p, actor) ? review(p, g, game, online, actor) : game
    }
  }
  if (id && !view.game) throw new Problem('This invitation is unavailable for this test wallet.')
  if (p.judge) return view
  view.inbox = await inboxView(db, p, actor, id)
  view.support = await supportView(db, p, actor, games, id)
  return view
}
