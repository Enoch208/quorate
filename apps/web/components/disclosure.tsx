import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import type { ReactNode } from 'react'
import { Icon } from './icon'

export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary>{title}<Icon icon={ArrowDown01Icon} /></summary>
      {children}
    </details>
  )
}
