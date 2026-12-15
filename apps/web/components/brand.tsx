import { display, game } from '@quorate/domain'

export const price = display(game.share)
export const kickoff = 'Thu 17 Dec · 19:00 GMT'
export const joinLabel = `Join for ${price} test CKB`

export function Logo() {
  return (
    <a href="/" aria-label="Quorate home" className="brand">
      <span className="crest" aria-hidden="true" />
      Quorate
    </a>
  )
}

export function Mode() {
  return (
    <span className="mode">
      <i aria-hidden="true" />
      Simulation · No funds move
    </span>
  )
}

export function Arrow() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 10 10"
      fill="currentColor"
      aria-hidden="true"
      className="pixel-arrow"
    >
      <path d="M3 2h1.35v1.2H3zm1.35 1.2H5.7v1.2H4.35zM5.7 4.4h1.35v1.2H5.7zM4.35 5.6H5.7v1.2H4.35zM3 6.8h1.35V8H3z" />
    </svg>
  )
}
