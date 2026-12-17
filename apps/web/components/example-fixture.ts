'use client'

import { useEffect, useState } from 'react'
import { exampleFixture } from '../lib/fixture-time'

export function useExampleFixture() {
  const [fixture, setFixture] = useState<ReturnType<typeof exampleFixture> | null>(null)
  useEffect(() => {
    let timer: number
    function refresh() {
      window.clearTimeout(timer)
      const next = exampleFixture(new Date())
      setFixture(next)
      timer = window.setTimeout(refresh, next.refreshAt - Date.now())
    }
    refresh()
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return fixture
}
