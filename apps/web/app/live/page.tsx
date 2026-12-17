import { LivePractice } from '../../components/live/practice'
import './live.css'

export const metadata = {
  title: 'Play a real testnet game — Quorate',
  description: 'Join nine teammates, set a limit and follow each payment and refund on Fiber testnet.',
  robots: { index: false, follow: false },
}

export default function LivePage() {
  return <LivePractice />
}
