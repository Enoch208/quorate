import { Navigation } from '../components/navigation'
import { Arrow, joinLabel, Logo, Mode } from '../components/brand'
import { Match, MatchStrip } from '../components/match'
import { Steps, Questions } from '../components/story'
import { MotionControl } from '../components/motion-control'

function Campaign() {
  return (
    <section className="campaign" aria-labelledby="headline">
      <div className="stage">
        <div className="art" aria-hidden="true">
          <div className="orbit" />
          <i className="sprite pendant" />
          <div className="left-end">
            <div className="block amber platform">
              <i className="sprite cat" />
            </div>
            <div className="block orange west" />
            <div className="block coral first" />
            <div className="block amber step">
              <i className="sprite club" />
            </div>
          </div>
          <div className="right-end">
            <div className="block orange east" />
            <div className="block amber slide" />
            <div className="block coral top" />
            <div className="block coral roll" />
            <div className="block red lift">
              <i className="sprite clock" />
            </div>
          </div>
        </div>
        <h1 id="headline">
          <span>
            One more <i className="sprite flag" aria-hidden="true" /> for
          </span>{' '}
          <span>five-a-side.</span>
        </h1>
      </div>
      <div className="hero-action">
        <a href="/demo" className="launch">
          <span className="tile">
            <i className="crest" />
          </span>
          {joinLabel}
          <span className="forward">
            <Arrow />
          </span>
        </a>
      </div>
    </section>
  )
}

function Footer() {
  return (
    <footer>
      <div className="foot-links">
        <div>
          <h3>Play</h3>
          <a href="#game">Riverside five-a-side</a>
          <a href="/demo">Choose your limit</a>
          <a href="/demo/returns">Try a paid game</a>
        </div>
        <div>
          <h3>For captains</h3>
          <a href="#how">How it works</a>
          <a href="#captains">Sharing the cost</a>
          <a href="#fallback">If a game is cancelled</a>
        </div>
        <div>
          <h3>Quorate</h3>
          <a href="#questions">FAQs</a>
          <a href="#funds">About the simulation</a>
          <a href="#main">Back to top ↑</a>
        </div>
      </div>
      <div className="foot-base">
        <Logo />
        <Mode />
        <MotionControl />
      </div>
      <div className="sunset" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i className="sprite cat" />
      </div>
    </footer>
  )
}

export default function Home() {
  return (
    <>
      <Navigation />
      <main id="main">
        <Campaign />
        <MatchStrip />
        <Match />
        <Steps />
        <Questions />
      </main>
      <Footer />
    </>
  )
}
