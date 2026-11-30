import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AuthSessionProvider } from '@/components/auth/AuthSessionProvider'
import { WorkspaceHeader } from '@/components/layout/WorkspaceHeader'
import { WorkspaceHeaderProvider } from '@/components/layout/WorkspaceHeaderContext'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { driverModeFromPathname } from '@/lib/git/route-mode'

export const metadata: Metadata = {
  title: 'Yggit',
  description: '世界树 Git 图谱与版本管理工作区',
}

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const { status, pathname } = await getServerAuthSession()

  if (status.authEnabled && !status.user) {
    if (status.needsSetup && driverModeFromPathname(pathname) === 'local') {
      redirect(`/setup?next=${encodeURIComponent(pathname)}`)
    }
    const nextParam = pathname && pathname !== '/' ? `?next=${encodeURIComponent(pathname)}` : ''
    redirect(`/login${nextParam}`)
  }

  return (
    <AuthSessionProvider initialSession={status}>
      <WorkspaceHeaderProvider>
        <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-paper text-ink">
          <WorkspaceHeader />
          <WorkspaceShell>{children}</WorkspaceShell>
        </div>
      </WorkspaceHeaderProvider>
    </AuthSessionProvider>
  )
}
