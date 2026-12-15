import { Arrow, Header, Sky } from '../components/brand'

export default function NotFound() {
  return (
    <>
      <Header />
      <main className="campaign missing">
        <Sky />
        <div className="hero-copy">
          <h1>Page not found.</h1>
          <p>This link doesn’t lead to a game.</p>
          <a className="pill launch homeward" href="/">
            Back to Quorate <Arrow />
          </a>
        </div>
      </main>
    </>
  )
}
