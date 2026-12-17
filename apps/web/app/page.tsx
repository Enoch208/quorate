import ArrowDown02Icon from '@hugeicons/core-free-icons/ArrowDown02Icon'
import { Icon } from '../components/icon'
import { WatchFilm } from '../components/film'
import { Dawn } from '../components/dawn'
import { MotionControl } from '../components/motion-control'
import { Navigation } from '../components/navigation'
import { Arrow, Header, Logo, Sky } from '../components/brand'
import { Match } from '../components/match'
import { Guide } from '../components/guide'
import { Payments, ReturnsStory, Questions } from '../components/story'

function Campaign() {
  return (
    <section className="campaign" aria-labelledby="headline">
      <Dawn />
      <div className="hero-copy">
        <h1 id="headline">Book a pitch. Split the cost.</h1>
        <p>Set a private limit. The captain pays nothing upfront. Nobody pays unless enough players join to cover the fee.</p>
        <div className="hero-actions">
          <div className="hero-roles">
            <a href="/demo" className="pill launch">Try as a player <Arrow /></a>
            <a href="/games/new" className="captain-link">Captain a game</a>
          </div>
          <div className="hero-mode">
            <small>Simulation in test CKB. No wallet needed.</small>
            <a className="live-link" href="https://live.usequorate.xyz">Or play a real Fiber testnet game</a>
          </div>
          <WatchFilm />
        </div>
      </div>
      <div className="campaign-tools">
        <a href="#game"><Icon icon={ArrowDown02Icon} size={18} /> See the split</a>
        <MotionControl />
      </div>
    </section>
  )
}

function Footer() {
  return (
    <footer>
      <Sky />
      <div className="container foot-links">
        <Logo />
        <div>
          <h3>Play</h3>
          <a href="/dashboard/games">My games</a>
          <a href="#game">Riverside five-a-side</a>
          <a href="/demo">Choose your limit</a>
          <a href="https://live.usequorate.xyz">Play a real testnet game</a>
          <a href="/demo/returns">See how refunds work</a>
        </div>
        <div>
          <h3>For captains</h3>
          <a href="/games/new">Create a game</a>
          <a href="#how">How it works</a>
          <a href="#captains">What the captain pays</a>
          <a href="#fallback">If a game falls through</a>
        </div>
        <div>
          <h3>Quorate</h3>
          <a href="#questions">FAQs</a>
          <a href="#funds">About the simulation</a>
          <a href="/evidence">Recorded Fiber runs</a>
          <a href="#main">Back to top ↑</a>
        </div>
      </div>
    </footer>
  )
}

export default function Home() {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <Header />
      <main id="main">
        <Campaign />
        <Navigation />
        <Match />
        <Payments />
        <div className="story">
          <Guide />
          <ReturnsStory />
        </div>
        <Questions />
      </main>
      <Footer />
    </>
  )
}
