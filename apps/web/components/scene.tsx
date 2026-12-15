'use client'

import Image from 'next/image'
import { useEffect, useRef } from 'react'
import { useMotion } from './motion-control'

export function Scene({ name, poster = false }: { name: string; poster?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { playing } = useMotion()
  useEffect(() => {
    const node = canvas.current
    const brush = node?.getContext('2d')
    if (!playing || !node || !brush) return
    let request = 0
    let frame = -1
    const source = new window.Image()
    const render = (progress: number) => {
      const cols = source.naturalWidth / node.width
      const count = cols * (source.naturalHeight / node.height)
      const next = Math.round(Math.max(0, Math.min(1, progress)) * (count - 1))
      if (next === frame) return
      frame = next
      const x = (frame % cols) * node.width
      const y = Math.floor(frame / cols) * node.height
      brush.drawImage(source, x, y, node.width, node.height, 0, 0, node.width, node.height)
    }
    const tick = () => {
      request = 0
      const { top, height } = node.getBoundingClientRect()
      const start = window.innerHeight - 0.1 * height
      const range = Math.min(window.innerHeight * 0.79, window.innerHeight * 0.38 + height * 0.65)
      render((start - top) / range)
    }
    const scroll = () => {
      if (!request) request = requestAnimationFrame(tick)
    }
    source.onload = () => {
      if (poster) {
        const start = performance.now()
        const advance = (now: number) => {
          const progress = (now - start) / 1250
          render(progress)
          if (progress < 1) request = requestAnimationFrame(advance)
        }
        request = requestAnimationFrame(advance)
      } else {
        window.addEventListener('scroll', scroll, { passive: true })
        window.addEventListener('resize', scroll)
        scroll()
      }
    }
    const loader = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          loader.disconnect()
          source.src = `/art/${name}-frames.webp`
        }
      },
      { rootMargin: '600px 0px' },
    )
    loader.observe(node)
    return () => {
      loader.disconnect()
      source.onload = null
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', scroll)
      cancelAnimationFrame(request)
      brush.clearRect(0, 0, node.width, node.height)
    }
  }, [name, playing, poster])
  return (
    <div className={poster ? 'scene scenery' : 'scene'} aria-hidden="true">
      <Image unoptimized src={`/art/${name}.webp`} alt="" width={360} height={240} preload={poster} />
      <canvas ref={canvas} width={360} height={240} />
    </div>
  )
}
