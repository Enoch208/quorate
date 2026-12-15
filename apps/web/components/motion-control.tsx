'use client'

import PauseIcon from '@hugeicons/core-free-icons/PauseIcon'
import PlayIcon from '@hugeicons/core-free-icons/PlayIcon'
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { Icon } from './icon'
import { watchScroll } from './scroll'

const MotionContext = createContext<{ playing: boolean; toggle: () => void } | null>(null)

export function MotionProvider({ children }: { children: ReactNode }) {
  const [playing, setPlaying] = useState<boolean | null>(null)
  useEffect(() => {
    const system = window.matchMedia('(prefers-reduced-motion: reduce)')
    function sync() {
      setPlaying(!system.matches)
    }
    sync()
    system.addEventListener('change', sync)
    return () => system.removeEventListener('change', sync)
  }, [])
  useEffect(() => {
    if (playing === null) return
    const stop = watchScroll(playing)
    document.body.dataset.motion = playing ? 'playing' : 'paused'
    return () => {
      stop()
      delete document.body.dataset.motion
    }
  }, [playing])
  return (
    <MotionContext.Provider value={{ playing: playing === true, toggle: () => setPlaying(!playing) }}>
      {children}
    </MotionContext.Provider>
  )
}

export function useMotion() {
  const state = useContext(MotionContext)
  if (state === null) throw new Error('Motion provider missing')
  return state
}

export function MotionControl() {
  const { playing, toggle } = useMotion()

  return (
    <button
      className="motion-toggle"
      type="button"
      aria-label={playing ? 'Pause animation' : 'Play animation'}
      onClick={toggle}
    >
      <Icon icon={playing ? PauseIcon : PlayIcon} size={16} />
    </button>
  )
}
