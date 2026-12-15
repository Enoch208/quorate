import { Arrow, Logo, Mode } from '../components/brand'
import { Scene } from '../components/scene'

export default function NotFound() {
  return (
    <>
      <header className="topbar demo-head">
        <Logo />
        <div className="spacer" />
        <Mode />
      </header>
      <main className="missing">
        <Scene name="riverside" poster />
        <h1>Page not found.</h1>
        <p>This link doesn’t lead to a game.</p>
        <a className="pill dark" href="/">
          Back to Quorate <Arrow />
        </a>
      </main>
    </>
  )
}
