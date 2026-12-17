import PlusSignIcon from '@hugeicons/core-free-icons/PlusSignIcon'
import { display, game, paidGame, waiting } from '@quorate/domain'
import { session } from '../app/evidence/runs'
import { Arrow, price, testCurrency } from './brand'
import { Icon } from './icon'

const [, nine] = waiting.options
const credit = display(paidGame.credit)
const before = display(paidGame.before.share)

export function Payments() {
  return (
    <section className="payments container" aria-labelledby="payments-title">
      <div>
        <h2 id="payments-title">What you pay</h2>
        <ul>
          <li>You never pay above your private limit.</li>
          <li>Nobody pays unless the group can afford an equal share.</li>
          <li>If more players join later, you automatically get the difference back.</li>
        </ul>
        <p>Quorate uses conditional payments on Fiber Network to settle your share and cancel unused holds without a charge or refund.</p>
      </div>
      <div className="recorded">
        <h3>Recorded on Fiber testnet</h3>
        <p>Private runs on <time dateTime={session.isoDate}>{session.date}</time>. This site simulates payments.</p>
        <dl>
          <div>
            <dt>Nine players couldn’t afford the split. Nobody paid.</dt>
            <dd>{display(waiting.released)} <small>test CKB</small><span>Released</span></dd>
          </div>
          <div>
            <dt>Ten paid <b>{price} test CKB</b> each. Unused holds were released.</dt>
            <dd>{display(game.total)} <small>test CKB</small><span>Collected</span></dd>
          </div>
          <div>
            <dt>Two joined a paid game. Eight players got money back.</dt>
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
            In a second game, eight of you paid {before}&nbsp;test&nbsp;CKB each. Two more join, so your share drops to {price}.
          </p>
          <p>The venue owes each of you <b>{credit} test CKB</b>. Your receipt shows when the money arrives.</p>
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
    `The pitch costs ${display(game.total)} test CKB. Split nine ways, that’s ${display(nine.share)} each. Only ${nine.eligible} players set a limit that high. Quorate won’t charge anyone extra to cover a teammate. With ten players, ${price} each works for everyone.`,
  ],
  [
    'fallback',
    'What happens if the game falls through?',
    'If the pitch never gets booked, Quorate releases the money held for the game. Nobody pays. If the venue cancels after you’ve paid, it owes you a full refund.',
  ],
  [
    'cost',
    'Can I be charged more than my limit?',
    'No. Quorate only books if everyone’s share is within their limit. Once the pitch is booked, your price can’t go up.',
  ],
  [
    'refund',
    'How do I know if I’ve been paid back?',
    'Check your receipt. “Owed to you” means the venue still needs to pay you. “You received” means the money has arrived.',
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
