import type { Metadata } from 'next'
import '@fontsource-variable/geist'
import '@fontsource-variable/inter'
import { MotionProvider } from '../components/motion-control'
import './base.css'
import './navigation.css'
import './motion.css'
import './home.css'
import './story.css'
import './booking.css'
import './scroll.css'

export const metadata: Metadata = {
  title: 'Quorate — Split the cost of five-a-side',
  description:
    'Set your limit, split the pitch and get the difference back when more players join. Try a simulated five-a-side booking.',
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
