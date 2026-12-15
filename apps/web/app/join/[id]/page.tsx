import { PlayerGame } from '../../../components/player-game'
import '../player.css'

export const metadata = { title: 'Game invitation — Quorate', robots: { index: false, follow: false } }

export default async function Invitation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <PlayerGame key={id} id={id} />
}
