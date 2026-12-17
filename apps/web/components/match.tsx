'use client'

import { display, quoted, waiting } from '@quorate/domain'
import { useState } from 'react'
import { Arrow, price, testCurrency } from './brand'
import { Phone } from './phone'

const [ten, nine] = waiting.options

export function Match() {
  const [preview, setPreview] = useState(false)
  const offer = preview ? quoted.options[0] : nine
  return (
    <section id="game" className="game" aria-labelledby="game-title">
      <div className="quote container" data-joined={preview}>
        <div className="intro">
          <h2 id="game-title">With you,<br />all ten can play.</h2>
          <p className="currency-note">{testCurrency}</p>
          <div className="choices">
            <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
              {nine.size} interested
            </button>
            <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
              {ten.size} with you
            </button>
          </div>
          <div className="explanation" aria-live="polite" aria-atomic="true">
            <p key={offer.size}>
              {preview
                ? <>All ten would pay <b>{price} test CKB</b> each. That’s within everyone’s limit.</>
                : <>With nine players, it’s <b>{display(offer.share)} test CKB</b> each. Only {offer.eligible} set a limit that high.</>}
            </p>
          </div>
        </div>
        <Phone count={offer.size} share={offer.share} />
        <div className="game-actions">
          <a className="pill" href="/demo">
            Join for {price} test CKB <Arrow />
          </a>
          <a className="reason" href="#short">Why can’t nine play?</a>
        </div>
      </div>
    </section>
  )
}
