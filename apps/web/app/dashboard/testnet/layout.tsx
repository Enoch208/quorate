'use client'

import { redirect, useParams } from 'next/navigation'
import { type ReactNode, useEffect, useState } from 'react'
import { useTestnet } from '../../../components/testnet/client'

function AccessCheck({ onReady }: { onReady: (ready: boolean) => void }) {
  const { id } = useParams<{ id?: string }>()
  const { view, failure, refresh } = useTestnet(id)
  useEffect(() => {
    if (view?.enabled) onReady(true)
  }, [view, onReady])

  if (view?.enabled === false) redirect('/evidence')
  if (failure) {
    return (
      <div className="workspace-error" role="alert">
        {failure} <button className="plain" type="button" onClick={refresh}>Check again</button>
      </div>
    )
  }
  return <p className="dash-loading" role="status">Checking testnet access…</p>
}

export default function TestnetLayout({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  return ready ? children : <AccessCheck onReady={setReady} />
}
