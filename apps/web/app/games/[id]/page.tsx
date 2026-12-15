import { ManageGame } from '../../../components/captain-manage'
import '../captain.css'

export const metadata = { title: 'Manage your game — Quorate' }

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <ManageGame id={id} />
}
