import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AdminLayoutFrame } from '@/components/admin/AdminLayoutFrame'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { isWebDualModeBuild, withDriverModePath } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const teamBinding = getClientTeamBindingStatus()
  const isBoundTeamAdmin = Boolean(teamBinding.connected && teamBinding.user?.role === 'admin')
  if (!isWebDualModeBuild()) {
    if (teamBinding.serverOrigin && !teamBinding.paused && !teamBinding.connected) {
      redirect('/login?next=%2Fadmin%2Fusers')
    }
    if (teamBinding.connected && !isBoundTeamAdmin) {
      redirect('/local/git')
    }
  }

  const { status } = await getServerAuthSession()
  // When server-side standalone auth is enabled without a bound Team admin, enforce server admin session.
  // In dual-mode web builds without standalone auth, AdminConsolePageContent enforces client-side Team Admin checks for both Local and browser-isolated Edge sessions.
  if (status.authEnabled && !isBoundTeamAdmin && !canAccessAdminUsersSettings(status)) {
    redirect(withDriverModePath('/git', 'local'))
  }

  return <AdminLayoutFrame>{children}</AdminLayoutFrame>
}
