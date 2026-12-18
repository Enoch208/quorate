'use client'

import { useEffect, useRef } from 'react'
import { preload } from 'react-dom'
import { useMotion } from './motion-control'

const motion = '(prefers-reduced-motion: no-preference)'
const phone = '(max-width: 600px)'
const mobileClip = '/art/dawn-mobile.mp4'
const desktopClip = '/art/dawn.mp4'
const poster = '/art/dawn.webp'

export function Dawn() {
  preload(poster, { as: 'image', fetchPriority: 'high' })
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
      // A reduced-motion visitor can still opt in after both sources were skipped.
      if (!layer.currentSrc && (layer.networkState === layer.NETWORK_NO_SOURCE || !matchMedia(motion).matches)) {
        layer.src = matchMedia(phone).matches ? mobileClip : desktopClip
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
        autoPlay
        muted
        playsInline
        loop
        preload="none"
        poster={poster}
        disablePictureInPicture
        onPlaying={(event) => { delete event.currentTarget.dataset.fallback }}
      >
        <source src={mobileClip} media={`${motion} and ${phone}`} type="video/mp4" />
        <source src={desktopClip} media={motion} type="video/mp4" />
      </video>
    </div>
  )
}
