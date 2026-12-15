import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'

type Props = {
  icon: IconSvgElement
  className?: string
  size?: number
}

export function Icon({ icon, className, size = 24 }: Props) {
  return <HugeiconsIcon icon={icon} className={className} size={size} strokeWidth={1.7} aria-hidden="true" />
}
