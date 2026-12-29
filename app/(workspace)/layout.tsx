import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const metadata: Metadata = {
  title: 'Yggit',
  description: '世界树 Git 图谱与版本管理工作区',
}

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { status, pathname, search } = await getServerAuthSession()
  const fullTarget = pathname && pathname !== '/' ? `${pathname}${search}` : ''
  const teamBinding = getClientTeamBindingStatus()
  const isTeamBound = Boolean(teamBinding.serverOrigin && !teamBinding.paused)
  const isAdminTarget = stripLocalPrefix(pathname || '').startsWith('/admin')

  if (isAdminTarget) {
    // In Personal/Desktop Client mode, /admin requires an active Team Server session (or explicit env-locked auth).
    if (teamBinding.serverOrigin && !teamBinding.connected) {
      const targetNext = pathname && pathname !== '/admin' ? `${pathname}${search}` : '/admin/users'
      redirect(`/login?next=${encodeURIComponent(targetNext)}`)
    }
    if (!teamBinding.serverOrigin && status.authEnabled && !status.user) {
      const targetNext = pathname && pathname !== '/admin' ? `${pathname}${search}` : '/admin/users'
      redirect(`/login?next=${encodeURIComponent(targetNext)}`)
    }
  } else if (isTeamBound && !teamBinding.connected) {
    // In Team mode, unauthenticated users must not see Git log, workdesk, or any workspace content.
    const nextParam = fullTarget ? `?next=${encodeURIComponent(fullTarget)}` : ''
    redirect(`/login${nextParam}`)
  } else if (process.env.YGGIT_AUTH_REQUIRED === '1' && status.authEnabled && !status.user) {
    const nextParam = fullTarget ? `?next=${encodeURIComponent(fullTarget)}` : ''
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
