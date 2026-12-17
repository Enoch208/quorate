import BatteryFullIcon from '@hugeicons/core-free-icons/BatteryFullIcon'
import SignalFull02Icon from '@hugeicons/core-free-icons/SignalFull02Icon'
import Wifi01Icon from '@hugeicons/core-free-icons/Wifi01Icon'
import { display, game } from '@quorate/domain'
import Image from 'next/image'
import phone from '../art/phone.png'
import { useExampleFixture } from './example-fixture'
import { Icon } from './icon'

const places = Array.from({ length: game.capacity }, (_, index) => index + 1)

function Dial({ count, share }: { count: number; share: bigint }) {
  return (
    <div className="dial">
      <svg viewBox="0 0 200 200" fill="none" aria-hidden="true">
        <circle cx="100" cy="100" r="82" stroke="#dceaff44" pathLength="300" strokeDasharray=".7 2.3" strokeWidth="3" />
        {places.map((place) => (
          <circle key={place} cx="100" cy="100" r="94" pathLength="100"
            strokeDasharray="8.7 91.3" strokeWidth="5" strokeLinecap="round"
            transform={`rotate(${(place - 1) * 360 / game.capacity - 87.65} 100 100)`}
            className={place <= count ? 'included' : 'empty'}
          />
        ))}
      </svg>
      <div>
        <small>Per player</small>
        <strong key={String(share)}>{display(share)}</strong>
        <span>test CKB</span>
      </div>
    </div>
  )
}

export function Phone({ count, share }: { count: number; share: bigint }) {
  const fixture = useExampleFixture()
  return (
    <figure className="phone" aria-label="Quorate match preview">
      <Image className="hardware" src={phone} alt="" sizes="(max-width: 760px) 100vw, 760px" placeholder="blur" />
      <div className="display">
        <div className="status-line" aria-hidden="true">
          19:00 <Icon icon={SignalFull02Icon} /><Icon icon={Wifi01Icon} /><Icon icon={BatteryFullIcon} />
        </div>
        <div className="phone-logo"><span className="crest" />Quorate</div>
        <div className="phone-game">
          Riverside five-a-side
          <span>{fixture?.preview}</span>
        </div>
        <Dial count={count} share={share} />
        <dl>
          <div><dt>Players</dt><dd>{count} / {game.capacity}</dd></div>
          <div><dt>Pitch fee</dt><dd>{display(game.total)} test CKB</dd></div>
        </dl>
      </div>
    </figure>
  )
}
