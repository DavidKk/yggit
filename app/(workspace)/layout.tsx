import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'

export const metadata: Metadata = {
  title: 'Yggit',
  description: '世界树 Git 图谱与版本管理工作区',
}

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { status, pathname } = await getServerAuthSession()
  const isAdminTarget = stripLocalPrefix(pathname || '').startsWith('/admin')

  if (status.authEnabled && !status.user) {
    const targetNext = isAdminTarget ? '/admin' : pathname
    if (status.needsSetup && (driverModeFromPathname(targetNext) === 'local' || isAdminTarget)) {
      redirect(`/setup?next=${encodeURIComponent(targetNext)}`)
    }
    const nextParam = targetNext && targetNext !== '/' ? `?next=${encodeURIComponent(targetNext)}` : ''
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
