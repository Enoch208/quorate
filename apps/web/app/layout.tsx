import type { Metadata } from 'next'
import '@fontsource-variable/dm-sans/standard.css'
import '@fontsource-variable/inter/wght.css'
import { MotionProvider } from '../components/motion-control'
import './base.css'
import './navigation.css'
import './home.css'
import './match.css'
import './story.css'
import './guide.css'
import './dashboard/dashboard.css'
import './booking.css'
import './fixture.css'
import './scroll.css'

export const metadata: Metadata = {
  title: 'Quorate — Split the cost of five-a-side',
  description:
    'Book a five-a-side pitch without paying for the whole team. Each player sets a private limit and pays an equal share only if enough players join.',
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" data-scroll-behavior="smooth">
      <body>
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  )
}
