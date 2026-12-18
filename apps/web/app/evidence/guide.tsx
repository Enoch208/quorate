import { display, football, paidGame } from '@quorate/domain'
import { Arrow } from '../../components/brand'
import { Disclosure } from '../../components/disclosure'
import type { Scenario } from './runs'

const route: [Scenario['id'], string][] = [
  ['F05', 'Nine fell short. Every hold was released without charge.'],
  ['F19', 'The tenth player made the split work. Only ten shares settled.'],
  ['F07', 'Two late arrivals lowered the share. The venue paid eight players back.'],
  ['F11', 'After two restarts, neither payment was duplicated.'],
  ['F13', 'Partial check. The refund stayed due until the player reconnected.'],
]

export function JudgeRoute() {
  return (
    <nav className="judge-route" aria-labelledby="judge-title">
      <h2 id="judge-title">Three-minute judge route</h2>
      <a href="https://live.usequorate.xyz">
        <b>Live</b><span>Play on Fiber · choose {display(eight.share)} test CKB<br />Ten team wallets. One game at a time.</span><Arrow />
      </a>
      <a href="/evidence?recording=B#check-receipt"><b>Busy?</b><span>Verify recording B · Refunds</span><Arrow /></a>
      <a href="/evidence/recovery"><b>Lab</b><span>Replay a restart after three refunds · Simulated wallets</span><Arrow /></a>
      {route.map(([id, proof]) => (
        <a key={id} href={`#${id}`}><b>{id}</b><span>{proof}</span><Arrow /></a>
      ))}
    </nav>
  )
}

const [ten, nine, eight] = football
const holds = [ten.share, nine.share - ten.share, eight.share - nine.share]

export function Holds() {
  return (
    <figure className="hold-example">
      <figcaption>One {display(eight.share)} test CKB limit, three conditional payments</figcaption>
      <div className="hold-parts">
        {holds.map((value, index) => (
          <div key={String(value)}>
            <b>{display(value)}</b>
            <span>{index === 0 ? 'Collected' : 'Cancelled'}</span>
          </div>
        ))}
      </div>
      <p>At ten players, the venue collects only {display(ten.share)}. Seven players had three holds each. Three had one each.</p>
      <Disclosure title="What the wallets check">
        <p>In F19, the tenth player kept the keys in their browser and approved one hold. The team ran the venue and other wallets. An interactive wallet can require three approvals at the higher limit.</p>
        <p>For each hold, the sender shows Inflight and the venue shows Received. Collection requires Success and Paid. Cancellation requires Failed and Cancelled or Expired. Both sides must show the lock has cleared for a final result.</p>
        <p>In F07, each earlier player was owed {display(paidGame.credit)} after paying {display(eight.share)}. A refund is a new payment from the venue to the player’s wallet.</p>
      </Disclosure>
    </figure>
  )
}
