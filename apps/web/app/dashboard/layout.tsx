import type { ReactNode } from 'react'
import { Workspace } from '../../components/dashboard/workspace'
import './overview.css'
import './records.css'

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <Workspace>{children}</Workspace>
}
