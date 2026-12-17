import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const metadata: Metadata = {
  title: 'Yggit',
  description: '世界树 Git 图谱与版本管理工作区',
}

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { status, pathname } = await getServerAuthSession()
  const isAdminTarget = stripLocalPrefix(pathname || '').startsWith('/admin')
  const isLocalClientRoute = driverModeFromPathname(pathname) === 'local' || isAdminTarget

  if (isLocalClientRoute) {
    // In Personal/Desktop Client mode, user login exists exclusively when a Team Server is configured.
    if (isAdminTarget) {
      const teamBinding = getClientTeamBindingStatus()
      if (teamBinding.serverOrigin && !teamBinding.connected) {
        const targetNext = pathname && pathname !== '/admin' ? pathname : '/local/settings/users'
        redirect(`/login?next=${encodeURIComponent(targetNext)}`)
      }
    }
  } else if (status.authEnabled && !status.user) {
    const nextParam = pathname && pathname !== '/' ? `?next=${encodeURIComponent(pathname)}` : ''
    redirect(`/login${nextParam}`)
  }

  return (
    <AuthSessionProvider initialSession={status}>
      <WorkspaceHeaderProvider>
        <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-paper text-ink">
          <WorkspaceShell header={<WorkspaceHeader />}>{children}</WorkspaceShell>
        </div>
      </WorkspaceHeaderProvider>
    </AuthSessionProvider>
  )
}
