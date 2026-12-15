import { TestnetPortal } from '../../../../components/testnet/portal'
import '../testnet.css'

export const metadata = { title: 'Testnet booking — Quorate', robots: { index: false, follow: false } }

export default async function TestnetGame({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <TestnetPortal key={id} id={id} />
}
