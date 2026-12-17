import LockKeyholeIcon from '@hugeicons/core-free-icons/LockKeyholeIcon'
import { display, football, game, join, waiting } from '@quorate/domain'
import Image from 'next/image'
import pitch from '../art/riverside.png'
import { WatchFilm } from './film'
import { useExampleFixture } from './example-fixture'
import { Icon } from './icon'
import { Ledger } from './receipt'

const limit = waiting.options[1].share
const booked = join(limit)

function LimitPreview() {
  return (
    <>
      <div className="scene-title"><Icon icon={LockKeyholeIcon} size={22} /> Your private limit</div>
      <strong>{display(limit)} <small>test CKB</small></strong>
      <dl className="rates">
        {football.map(({ size, share }) => (
          <div key={size}>
            <dt>{size} players</dt>
            <dd>{display(share)} each</dd>
            <dd>{share > limit ? 'Over limit' : share === limit ? 'At limit' : 'Below limit'}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

function SplitPreview({ full }: { full: boolean }) {
  const outcome = full ? booked : waiting
  return (
    <>
      <div className="scene-title"><span className="crest" />{full ? 'With ten players' : 'No booking with nine'}</div>
      <strong>{display(full ? game.share : outcome.collected)} <small>test CKB {full ? 'each' : 'charged'}</small></strong>
      <Ledger rows={full ? [
        ['Your limit', limit],
        ['Released without charge', limit - game.share],
        ['Pitch fee', outcome.collected],
      ] : [
        ['Total held for the team', outcome.reserved],
        ['Released without charge', outcome.released],
        ['Venue receives', outcome.collected],
      ]} />
    </>
  )
}

export function MatchScenes({ scene }: { scene: string }) {
  const fixture = useExampleFixture()
  const invite = scene === 'invite'
  return (
    <figure className="pitch" data-scene={scene}>
      <Image
        src={pitch}
        alt="An evening game at a floodlit five-a-side pitch"
        sizes="(max-width: 900px) 100vw, (max-width: 1800px) 54vw, 940px"
        placeholder="blur"
      />
      <div className="pitch-shade" />
      <div className="scene-frame" key={scene}>
        {invite ? (
          <div className="invitation">
            <span>London · {fixture?.date}</span>
            <strong>Riverside five-a-side</strong>
            <span>{fixture?.hours} · {display(game.total)} test CKB</span>
          </div>
        ) : (
          <div className="scene-sheet">
            {scene === 'limit' ? <LimitPreview /> : <SplitPreview full={scene === 'book'} />}
          </div>
        )}
      </div>
      <WatchFilm />
    </figure>
  )
}
