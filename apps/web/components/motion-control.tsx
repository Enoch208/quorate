'use client'

import { Pause, Play } from 'lucide-react'
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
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
    document.body.dataset.motion = playing ? 'playing' : 'paused'
    return () => {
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
  useEffect(() => {
    if (playing) return watchScroll()
  }, [playing])
  return (
    <button type="button" onClick={toggle}>
      {playing ? <Pause size={16} /> : <Play size={16} />}
      {playing ? 'Pause animation' : 'Play animation'}
    </button>
  )
}
