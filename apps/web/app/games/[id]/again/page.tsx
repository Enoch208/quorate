import { RepeatGame } from '../../../../components/captain-repeat'
import '../../captain.css'

export const metadata = { title: 'Play again — Quorate' }

export default async function PlayAgainPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <RepeatGame id={id} />
}
