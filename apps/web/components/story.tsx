import PlusSignIcon from '@hugeicons/core-free-icons/PlusSignIcon'
import { display, game, paidGame, waiting } from '@quorate/domain'
import { session } from '../app/evidence/runs'
import { Arrow, price, testCurrency } from './brand'
import { Icon } from './icon'

const [, nine, eight] = waiting.options
const credit = display(paidGame.credit)
const before = display(paidGame.before.share)

export function Payments() {
  return (
    <section className="payments container" aria-labelledby="payments-title">
      <div>
        <h2 id="payments-title">What you pay</h2>
        <ul>
          <li>You never pay above your private limit.</li>
          <li>Nobody pays unless enough players can afford an equal share.</li>
          <li>When more players join a paid game, your share falls automatically. The venue owes you the difference.</li>
        </ul>
        <p>Your receipt shows “Owed to you” until the payment arrives. In a shared demo, choose “Simulate receiving”. In a private Fiber game, claim the payment and keep your wallet online. In live practice, Quorate claims refunds automatically for the team wallets.</p>
      </div>
      <div className="recorded">
        <h3>Recorded on Fiber testnet</h3>
        <p>Private runs on <time dateTime={session.isoDate}>{session.date}</time>. This site simulates payments.</p>
        <dl>
          <div>
            <dt><a href="/evidence#F05">Nine players couldn’t afford the split. Nobody paid.</a></dt>
            <dd>{display(waiting.released)} <small>test CKB</small><span>Released</span></dd>
          </div>
          <div>
            <dt><a href="/evidence#F19">Ten paid <b>{price} test CKB</b> each. Unused holds were released.</a></dt>
            <dd>{display(game.total)} <small>test CKB</small><span>Collected</span></dd>
          </div>
          <div>
            <dt><a href="/evidence#F07">Two joined a paid game. Eight players got money back.</a></dt>
            <dd>{credit} <small>test CKB</small><span>Per earlier player</span></dd>
          </div>
        </dl>
        <a className="step-link" href="/evidence">See all recorded runs <Arrow /></a>
      </div>
    </section>
  )
}

export function ReturnsStory() {
  return (
    <section id="return" className="repayment" aria-labelledby="return-title">
      <div className="container">
        <div className="rebate-figure" aria-hidden="true">
          <div className="rebate-ring" />
          <div>
            <span>Owed to you</span>
            <strong>{credit}</strong>
            <span>test CKB</span>
          </div>
        </div>
        <div className="repayment-copy">
          <h2 id="return-title">When more join,<br />you pay less.</h2>
          <p>
            In a separate game, eight players paid {before}&nbsp;test&nbsp;CKB each. Two more join. Your share drops automatically to {price}.
          </p>
          <p>The venue owes each earlier player <b>{credit} test CKB</b>. Simulate all eight refunds to see the receipt change from “Owed to you” to “You received”.</p>
          <a className="pill" href="/demo/returns">Try the refund demo <Arrow /></a>
        </div>
      </div>
    </section>
  )
}

const answers = [
  [
    'captains',
    'Does the captain pay for everyone upfront?',
    'No. Each player pays the venue directly. The captain only pays for their own place.',
  ],
  [
    'short',
    'Why can’t nine play?',
    `The pitch costs ${display(game.total)} test CKB. Split nine ways, that’s ${display(nine.share)} each. Only ${nine.eligible} players set a limit that high. With eight, the price rises to ${display(eight.share)}. Only ${eight.eligible} can pay that much. With ten players, ${price} each works for everyone.`,
  ],
  [
    'secured',
    'When is the pitch secured?',
    'Public games reserve no pitch. In a private venue game, staff hold the slot on their calendar. Once Quorate verifies the full payment, staff recheck the hold and confirm the booking with a reference. If the venue refuses after collection, it owes each payer a full refund. A paid place doesn’t guarantee attendance. Ask the venue about missed games.',
  ],
  [
    'fallback',
    'What happens if the game falls through?',
    'If no group can cover the fee, all holds are released without charge. If the venue refuses the booking after collection, it owes each player what they paid. Unused holds are still released. A venue cancellation also requires repayment of the remaining balance.',
  ],
  [
    'cost',
    'Can I be charged more than my limit?',
    `No. We book the largest group that can all pay the same share. In another game, eight players can pay ${display(eight.share)} test CKB each. A ninth sets a limit of ${price}. That’s below the nine-way price of ${display(nine.share)}. If joining closes now, eight get places. The ninth gets no place and their hold is released without charge.`,
  ],
  [
    'refund',
    'How do I know if I’ve been paid back?',
    'Your share falls automatically. “Owed to you” stays on the receipt until the venue pays you back. In a shared demo, open your receipt in this browser and choose “Simulate receiving”. The captain can simulate all refunds. In live practice, Quorate claims refunds for all ten team wallets. On private Fiber testnet, choose “Claim”, then confirm the request. Keep your wallet online so the venue can pay it directly. If you go offline, reconnect and refresh the receipt. Check for “Received”.',
  ],
  [
    'funds',
    'What is test CKB?',
    testCurrency,
  ],
]

export function Questions() {
  return (
    <section className="questions" id="questions">
      <div className="container">
        <div>
          <h2>Before you play</h2>
          <a href="/demo" className="pill">
            Try a booking <Arrow />
          </a>
        </div>
        <div>
          {answers.map(([id, title, text]) => (
            <details id={id} key={id}>
              <summary>
                {title}
                <Icon icon={PlusSignIcon} size={22} />
              </summary>
              <p>{text}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
