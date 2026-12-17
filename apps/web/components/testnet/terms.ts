import { amount } from '../../lib/games'
import type { Command, LiveGame } from '../../lib/testnet'
import type { ApprovalWallet } from './wallet'

export type Instruction = Extract<Command, { action: 'join' | 'claim' | 'leave' | 'close' | 'confirm' | 'reject' | 'cancel' }>
export type Action = Instruction['action']

export function refundAmount(game: LiveGame) {
  const inProgress = game.proofs.some(proof => proof.kind !== 'hold' &&
    proof.status !== 'Received' && proof.status !== 'Refund due')
  return inProgress ? 'available refunds' : `${game.owed} test CKB`
}

function joinTerms(game: LiveGame, limit: string, wallet?: ApprovalWallet) {
  const price = `${limit} test CKB`
  if (game.state !== 'booked') {
    if (game.exactEight) return {
      button: `Hold ${price}`,
      text: `Your prepared wallet will reserve ${price} in one hold. You pay this amount only if all eight holds are verified when joining closes. The venue then confirms the booking.`,
    }
    if (game.reduction) return {
      button: wallet ? `Request ${price} hold` : `Hold ${price}`,
      text: `The venue reduced the total to ${game.total} test CKB. ${wallet ? 'Approve the hold in your wallet.' : 'Your prepared wallet will reserve your share.'} The venue can collect ${price} only if all ten players join.`,
    }
    if (wallet) return {
      button: `Request ${price} hold`,
      text: `Approve each hold separately in your ${wallet.kind} wallet. When joining closes, the venue collects only your agreed share. Unused holds are released.`,
    }
    return {
      button: `Hold up to ${price}`,
      text: 'Your prepared wallet will reserve this limit. When joining closes, Fiber collects the agreed share and releases any unused hold. The venue then confirms the reservation.',
    }
  }
  if (game.nextPrice && amount(limit) < amount(game.nextPrice)) {
    return {
      button: `Queue at ${price}`,
      text: wallet ?
        'When one more player joins, return here to approve your payment in your wallet. You can leave the queue before then.' :
        'You authorise payment when one more player joins. You can leave the queue before that happens. If nobody joins by kick-off, you pay nothing.',
    }
  }
  if (wallet) return {
    button: `Request ${price} payment`,
    text: `You must approve this share in your ${wallet.kind} wallet. The venue then confirms your place. If declined, you can claim the payment back.`,
  }
  return { button: `Join for ${price}`, text: 'Fiber will collect your share now. The venue must approve the extra places. A declined place creates a refund claim.' }
}

export function terms(game: LiveGame, review: Instruction, wallet?: ApprovalWallet) {
  const admission = game.state === 'admission-funded'
  const calendar = game.inventory
  switch (review.action) {
    case 'join':
      return joinTerms(game, review.limit ?? '', wallet)
    case 'close':
      if (game.exactEight) return game.price
        ? { button: 'Close and collect', text: `Collect ${game.price} test CKB from each of the eight players. The venue must confirm the booking after all eight payments arrive.` }
        : { button: 'Close without booking', text: 'Fewer than eight holds are verified. Closing now releases all holds and ends the game.' }
      return game.price
        ? { button: 'Close and collect', text: `Close joining now and collect ${game.price} test CKB per eligible player. Unused holds will be released. The venue still needs to confirm.` }
        : { button: 'Close without booking', text: 'No split works with the verified holds. Closing now releases the holds and ends this game.' }
    case 'confirm':
      if (game.replacement?.phase === 'funded') return {
        button: 'Confirm replacement', text: 'Transfer the place to the new player. The previous player can claim the current share back.',
      }
      if (admission) return {
        button: 'Confirm extra places',
        text: calendar && !calendar.practice ?
          'Update the player count on the venue calendar first. Once you confirm, earlier players can claim the difference.' :
          'Add the new players to this test reservation. Earlier players will be owed the reduction in their shares.',
      }
      if (calendar && !calendar.practice) return {
        button: 'Start calendar check',
        text: 'Start this check before confirming the hold on your calendar. The pitch will stay blocked, even if the hold expires. You’ll record the final result separately.',
      }
      return {
        button: 'Confirm reservation',
        text: !calendar ? 'Accept the paid roster and issue an internal test reservation. This does not reserve a real pitch.' :
          'Confirm the entry on the practice calendar. This does not reserve a real pitch.',
      }
    case 'reject':
      if (game.replacement?.phase === 'funded') return {
        button: 'Decline replacement', text: 'Keep the original player’s place. The substitute can claim their payment back.',
      }
      if (game.state === 'open') return {
        button: 'Decline slot',
        text: 'End joining and release any player holds without a charge. Remove any block you placed on the calendar.',
      }
      return admission
        ? { button: 'Decline extra places', text: 'Keep the original roster. New players who paid will be owed their money back.' }
        : { button: 'Decline reservation', text: 'End this booking. Players who paid will be owed their money back.' }
    case 'cancel':
      return { button: 'Cancel game', text: game.state === 'booked' ? 'Cancel the reservation for everyone. Each player will be owed their remaining share.' : 'End joining for everyone and request release of all holds.' }
    case 'leave':
      return { button: 'Leave game', text: 'Give up your place. Any held amount will be marked for release. Check your receipt for confirmation.' }
    case 'claim':
      if (wallet?.kind === 'phone' && wallet.device) return {
        button: `Request ${refundAmount(game)}`,
        text: 'After requesting the refund, switch to your original wallet tab. Keep it visible while it reconnects. Your receipt will show the amount as due until both wallets confirm.',
      }
      return { button: `Request ${refundAmount(game)}`, text: 'Request a transfer from the venue to your wallet. The amount stays due until the receiving wallet confirms it.' }
  }
}
