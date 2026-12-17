import type { Command } from '../../lib/testnet.ts'
import { Problem, render } from './booking.ts'
import { guideToken, type Profile } from './config.ts'
import { eligible, terminal } from './engine-model.ts'
import { latest, type RecordGame } from './journal.ts'
import { finished } from './practice.ts'
import { service } from './service.ts'
import { type DB, operating, revise } from './store.ts'

type Step = { actor: string; action: 'grant' | 'practiceLineup' | 'cancel' | 'close' | 'confirm' | 'claim' }

export function guideStep(g: RecordGame, online: boolean, now: number): Step | undefined {
  if (!g.judgeSession || !g.inventory?.practice || g.lease || finished(g, now) || (g.guideFailure?.retryAt ?? 0) > now) return
  const { state, legs, players } = g.engine
  if (state === 'booked') return { actor: 'V', action: 'cancel' }
  if (state === 'open' && now < Date.parse(g.slot.deadline)) {
    if (g.guideFailure || players.some(player => !player.active)) return { actor: 'P01', action: 'cancel' }
    if (!online) return
    if (g.inventory.status === 'pending') return { actor: 'V', action: 'grant' }
    if (!players.length) return { actor: 'P01', action: 'practiceLineup' }
    if (eligible(g.engine).length === 10 && render(g, 'P01', now, online).canClose)
      return { actor: 'P01', action: 'close' }
  }
  if (!online) return
  if (state === 'funded' && legs.every(terminal) && render(g, 'V', now, online).canConfirm)
    return { actor: 'V', action: 'confirm' }
  const due = legs.find(l => l.kind !== 'hold' && l.status === 'new' && !latest(g, l))
  if (due) return { actor: due.player, action: 'claim' }
}

async function perform(db: DB, p: Profile, g: RecordGame, step: Step) {
  const { actor, action } = step
  const { id, version, judgeSession } = g
  const token = guideToken(p, actor)
  const act = (input?: Command) => service(db, p, actor, id, input, token, judgeSession)
  if (action === 'grant') {
    await act({ action, id, version, calendarReference: `Practice-${id.slice(0, 12)}`, attested: true })
  } else if (action === 'practiceLineup') {
    const review = (await act()).game?.practiceLineup
    if (!review) throw new Problem('The nine prepared wallets could not be checked.')
    await act({ action, game: id, version, approval: review.approval, accepted: true })
  } else {
    await act({ action, id, version })
  }
}

export async function advanceGuide(db: DB, p: Profile, g: RecordGame) {
  if (!p.judge || !g.judgeSession || g.lease || finished(g, Date.now())) return false
  const step = guideStep(g, await operating(db, p.pool), Date.now())
  if (!step) return false
  try {
    await perform(db, p, g, step)
  } catch (error) {
    if (!(error instanceof Problem)) throw error
    await revise(db, p.pool, g.id, 'worker', 'guideFailure', current => {
      if (current.version !== g.version) return
      const opening = current.engine.state === 'open' && step.action !== 'cancel'
      current.guideFailure = {
        message: opening ? 'The captain couldn’t complete the booking. Check the verified totals below.' :
          'The next step could not be verified. We’ll check the booking again.',
        retryAt: Date.now() + (opening ? 0 : 5000),
      }
    })
  }
  return true
}
