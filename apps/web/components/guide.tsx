'use client'

import { display, game, waiting } from '@quorate/domain'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Arrow, price } from './brand'
import { MatchScenes } from './match-scenes'
import { useMotion } from './motion-control'

const nine = waiting.options[1]
const steps = [
  {
    id: 'invite',
    title: 'Invite the team',
    text: 'The captain sends one link with the venue, kick-off time and pitch fee. No one has to pay for the whole team.',
    action: 'Open the invitation',
  },
  {
    id: 'limit',
    title: 'Set your limit',
    text: 'Set a private limit. We book the largest group that can all pay the same share. If you miss out, we release your hold without charge.',
    action: 'Set my limit',
  },
  {
    id: 'book',
    title: 'Pay your share',
    text: `Ten players split ${display(game.total)} test CKB. If all ten join and your limit is ${display(nine.share)}, you pay ${price}. The other ${display(nine.share - game.share)} is never charged.`,
    action: 'Join the game',
  },
  {
    id: 'shortfall',
    title: 'What if we’re one short?',
    text: `Only ${nine.eligible} of ${nine.size} players can pay ${display(nine.share)} each. If nobody else joins by the deadline, no one pays.`,
    action: 'See the maths',
  },
]

export function Guide() {
  const root = useRef<HTMLElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const { playing } = useMotion()

  const choose = useCallback((index: number) => {
    setActive(index)
    const stage = root.current
    const content = panel.current
    if (!stage || !content) return
    const range = stage.offsetHeight - content.offsetHeight
    if (range < 1) {
      const image = content.querySelector('.pitch')?.getBoundingClientRect()
      const rows = content.querySelectorAll('.chapter button')
      const copy = content.querySelectorAll<HTMLElement>('.step-copy>div')[index]
      if (!image || !copy || window.innerWidth > 900) return
      const bar = document.querySelector('header')?.offsetHeight ?? 0
      const controls = Array.from(rows).slice(0, index + 1).reduce((sum, row) => sum + row.clientHeight + 1, 0)
      const bottom = rows[0].getBoundingClientRect().top + controls + copy.scrollHeight
      const revealImage = Math.min(image.top - bar - 12, 0)
      window.scrollBy({ top: Math.max(revealImage, bottom - window.innerHeight) })
      return
    }
    const start = stage.getBoundingClientRect().top - parseFloat(getComputedStyle(content).top)
    const offset = (index + .5) / steps.length
    window.scrollBy({ top: start + range * offset, behavior: 'instant' })
  }, [])

  useEffect(() => {
    const stage = root.current
    const content = panel.current
    if (!stage || !content) return
    let previous = -1
    let request = 0
    function update() {
      request = 0
      if (!playing || !stage || !content) return
      const range = stage.offsetHeight - content.offsetHeight
      if (range < 1) return
      const progress = (parseFloat(getComputedStyle(content).top) - stage.getBoundingClientRect().top) / range
      const index = Math.min(steps.length - 1, Math.max(0, Math.floor(progress * steps.length)))
      if (index !== previous) {
        previous = index
        if (!stage.querySelector('.step-copy:focus-within')) setActive(index)
      }
    }
    function schedule() {
      if (!request) request = requestAnimationFrame(update)
    }
    function followLink() {
      const index = steps.findIndex((step) => location.hash === `#${step.id}`)
      if (index >= 0) choose(index)
    }
    update()
    followLink()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    window.addEventListener('hashchange', followLink)
    return () => {
      cancelAnimationFrame(request)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('hashchange', followLink)
    }
  }, [playing, choose])

  return (
    <section className="steps" id="how" ref={root} aria-labelledby="guide-title">
      <div className="guide" ref={panel}>
        <div className="guide-grid container">
          <h2 id="guide-title">Book together.<br />Pay separately.</h2>
          <div className="chapters">
            {steps.map(({ id, title, text, action }, index) => (
              <div key={id} id={id} className="chapter">
                <h3>
                  <button
                    type="button"
                    aria-expanded={index === active}
                    aria-disabled={index === active}
                    aria-controls={`${id}-copy`}
                    onClick={() => { if (index !== active) choose(index) }}
                  >
                    {title}
                  </button>
                </h3>
                <div className="step-copy" id={`${id}-copy`} inert={index !== active}>
                  <div>
                    <p>{text}</p>
                    <a className="step-link" href={id === 'shortfall' ? '#short' : '/demo'}>{action} <Arrow /></a>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <MatchScenes scene={steps[active].id} />
        </div>
      </div>
    </section>
  )
}
