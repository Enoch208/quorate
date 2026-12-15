'use client'

import { useEffect, useState } from 'react'
import { Arrow } from './brand'

export function StepIndex({ links }: { links: { id: string; label: string }[] }) {
  const [current, setCurrent] = useState(links[0].id)
  useEffect(() => {
    const blocks = links.map(({ id }) => document.getElementById(id))
    function update() {
      const first = blocks.find((b) => b && b.getBoundingClientRect().bottom > window.innerHeight * 0.38)
      if (first) setCurrent(first.id)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [links])
  return (
    <nav aria-label="How it works">
      {links.map(({ id, label }) => (
        <a key={id} aria-current={current === id ? 'location' : undefined} href={`#${id}`}>
          {label}
          <Arrow />
        </a>
      ))}
    </nav>
  )
}
