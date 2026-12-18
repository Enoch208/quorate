'use client'

import { useEffect, useRef } from 'react'
import { useMotion } from './motion-control'

export function Dawn() {
  const video = useRef<HTMLVideoElement>(null)
  const { playing } = useMotion()
  useEffect(() => {
    const layer = video.current
    if (!layer || !playing) return
    let visible = false
    function sync() {
      if (!layer) return
      if (!visible || document.hidden || document.querySelector('dialog.film[open]')) {
        layer.pause()
        return
      }
      layer.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        layer.dataset.fallback = 'poster'
      })
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    }, { rootMargin: '-64px 0px 0px' })
    observer.observe(layer)
    const dialogs = document.querySelectorAll('dialog.film')
    for (const dialog of dialogs) dialog.addEventListener('toggle', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      for (const dialog of dialogs) dialog.removeEventListener('toggle', sync)
      document.removeEventListener('visibilitychange', sync)
      layer.pause()
    }
  }, [playing])
  return (
    <div className="sky" aria-hidden="true">
      <video
        className="horizon"
        ref={video}
        muted
        playsInline
        loop
        preload="none"
        poster="/art/dawn.webp"
        disablePictureInPicture
        onPlaying={(event) => { delete event.currentTarget.dataset.fallback }}
      >
        <source src="/art/dawn-mobile.mp4" media="(max-width: 600px)" type="video/mp4" />
        <source src="/art/dawn.mp4" type="video/mp4" />
      </video>
    </div>
  )
}
