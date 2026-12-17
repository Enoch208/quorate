'use client'

import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import PauseIcon from '@hugeicons/core-free-icons/PauseIcon'
import PlayIcon from '@hugeicons/core-free-icons/PlayIcon'
import ReplayIcon from '@hugeicons/core-free-icons/ReplayIcon'
import { display, game, waiting } from '@quorate/domain'
import { useRef, useState } from 'react'
import { testCurrency } from './brand'
import { Icon } from './icon'

const nine = waiting.options[1]
const description = [
  `With ${nine.size} players, the pitch costs ${display(nine.share)} test CKB each. Only ${nine.eligible} players set a limit that high.`,
  `You join with a limit of ${display(nine.share)} test CKB.`,
  `The pitch is booked with ${game.capacity} players at ${display(game.share)} each. The unused ${display(nine.share - game.share)} is never charged.`,
  `The venue receives ${display(game.total)} test CKB in this demo.`,
].join(' ')

export function WatchFilm() {
  const dialog = useRef<HTMLDialogElement>(null)
  const film = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const ended = time >= 20
  const playbackIcon = ended ? ReplayIcon : playing ? PauseIcon : PlayIcon

  function toggle() {
    const video = film.current
    if (!video) return
    if (!video.paused) {
      video.pause()
      return
    }
    setError(false)
    video.play().catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === 'AbortError') return
      setError(true)
    })
  }

  function open() {
    if (!film.current || !dialog.current) return
    dialog.current.showModal()
    film.current.currentTime = 0
    setTime(0)
    toggle()
  }

  return (
    <>
      <button type="button" className="watch" onClick={open} aria-haspopup="dialog">
        <Icon icon={PlayIcon} size={16} /> Watch demo <span>0:20</span>
      </button>
      <dialog
        ref={dialog}
        className="film"
        aria-label="Riverside booking demo"
        aria-description={testCurrency}
        onClose={() => film.current?.pause()}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close()
        }}
      >
        <button className="close-film" type="button" aria-label="Close video" onClick={() => dialog.current?.close()}>
          <Icon icon={Cancel01Icon} />
        </button>
        <video
          ref={film}
          muted
          playsInline
          preload="none"
          src="/art/booking.mp4"
          aria-label="How a tenth player lowers the price in a simulated booking"
          aria-description={description}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        />
        <div className="playback">
          <button type="button" onClick={toggle} aria-label={ended ? 'Replay video' : playing ? 'Pause video' : 'Play video'}>
            <Icon icon={playbackIcon} size={20} />
          </button>
          <input
            aria-label="Video position"
            aria-valuetext={`${Math.floor(time)} of 20 seconds`}
            type="range"
            min="0"
            max="20"
            step="0.1"
            value={time}
            onChange={(event) => {
              const position = event.currentTarget.valueAsNumber
              setTime(position)
              if (film.current) film.current.currentTime = position
            }}
          />
          <span>0:{String(Math.floor(time)).padStart(2, '0')} / 0:20</span>
        </div>
        <div className="currency-note">{testCurrency}</div>
        {error && <p role="alert">Video unavailable. <a href="/demo">Try the simulation</a></p>}
      </dialog>
    </>
  )
}
