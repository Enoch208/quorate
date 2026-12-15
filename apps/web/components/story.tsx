import { Scene } from './scene'
import { Plus } from 'lucide-react'
import { display, game, paidGame, waiting } from '@quorate/domain'
import { Arrow, price } from './brand'
import { StepIndex } from './step-index'

const [full, nine] = waiting.options
const credit = display(paidGame.credit)
const oldPrice = display(paidGame.before.share)
const steps = [
  {
    id: 'invite',
    label: 'The invitation',
    image: 'plan',
    title: 'One link for the whole team.',
    text: 'The captain shares a pitch, a price and a deadline. The players decide privately how much they can spend.',
    action: 'View the game',
    href: '#game',
  },
  {
    id: 'limit',
    label: 'Your limit',
    image: 'limit',
    title: 'Set the most you’ll pay.',
    text: 'Your teammates never see your limit. Nobody has to cover another player’s share if the group falls short.',
    action: 'Choose your limit',
    href: '/demo',
  },
  {
    id: 'book',
    label: 'The booking',
    image: 'riverside',
    title: 'Play when the price works.',
    text: `Riverside costs ${display(game.total)} test CKB. If you join, all ${game.capacity} players can afford ${price} each. Everyone pays the venue directly.`,
    action: 'Try the booking',
    href: '/demo',
  },
  {
    id: 'return',
    label: 'Money back',
    image: 'returns',
    title: 'More players. A smaller share.',
    text: `In a separate game, eight players paid ${oldPrice} each. Two more join. The venue owes each original player ${credit} test CKB.`,
    action: 'Check the receipt',
    href: '/demo/returns',
  },
]

export function Steps() {
  return (
    <section className="steps" id="how">
      <h2>
        <span>From the group chat</span>
        <br /> <span>to the pitch.</span>
      </h2>
      <div className="guides container">
        <StepIndex links={steps.map(({ id, label }) => ({ id, label }))} />
        <div className="chapters">
          {steps.map(({ id, image, title, text, action, href }) => (
            <article id={id} key={id}>
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
                <a className="pill" href={href}>
                  {action} <Arrow />
                </a>
              </div>
              <Scene name={image} />
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}

const answers = [
  [
    'captains',
    'Does the captain cover a missing share?',
    'No. The captain shares the link and pays only for their own place. If the group can’t afford an equal split by the deadline, the game is off and uncollected holds are released.',
  ],
  [
    'short',
    'Why can’t nine play?',
    `Riverside costs ${display(game.total)} test CKB. With nine, the price is ${display(nine.share)} each. Only ${nine.eligible} can afford that. With you, all ${full.size} can afford ${price} each. Nobody needs to raise their limit.`,
  ],
  [
    'fallback',
    'What if we fall short?',
    'If too few players can afford an equal share, no payment is collected. Reserved amounts are released. If the venue cancels after collection, the receipt shows repayments separately.',
  ],
  [
    'cost',
    'Can my price go up?',
    'You set a maximum for one game. The group can change before booking, but your charge can’t exceed your limit. Once your place is confirmed, someone dropping out won’t increase your price.',
  ],
  [
    'refund',
    'What happens if more people join?',
    `In a separate game, eight players paid ${oldPrice} each. Two more join, bringing the price down to ${price}. Each earlier player is now owed ${credit} test CKB. The receipt shows when it arrives.`,
  ],
  [
    'funds',
    'Does the demo use real money?',
    'No. The players, venue, payments and receipts are simulated. Test CKB has no cash value here. You don’t need a wallet or account, and the example charges no fees.',
  ],
]

export function Questions() {
  return (
    <section className="questions" id="questions">
      <div className="container">
        <div>
          <h2>Before kick-off</h2>
          <a href="/demo/returns" className="pill dark">
            Try money back <Arrow />
          </a>
        </div>
        <div>
          {answers.map(([id, title, text]) => (
            <details id={id} key={id}>
              <summary>
                {title}
                <Plus size={22} />
              </summary>
              <p>{text}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
