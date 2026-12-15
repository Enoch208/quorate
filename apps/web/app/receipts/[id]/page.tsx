import { PlayerGame } from '../../../components/player-game'
import '../../join/player.css'

export const metadata = { title: 'Your receipt — Quorate', robots: { index: false, follow: false } }

export default async function PersonalReceipt({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <PlayerGame key={id} id={id} receipt />
}
