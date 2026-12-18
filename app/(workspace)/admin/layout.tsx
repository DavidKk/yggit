import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AdminLayoutFrame } from '@/components/admin/AdminLayoutFrame'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { withDriverModePath } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
}

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Edge-only cloud builds have no server Admin Console.
  if (withDriverModePath('/admin', 'local') !== '/local/admin') {
    redirect('/git')
  }

  const teamBinding = getClientTeamBindingStatus()
  if (teamBinding.serverOrigin && !teamBinding.connected) {
    redirect('/login?next=%2Fadmin%2Fusers')
  }
  const isBoundTeamAdmin = Boolean(teamBinding.connected && teamBinding.user?.role === 'admin')
  if (teamBinding.connected && !isBoundTeamAdmin) {
    redirect('/local/git')
  }

  const { status } = await getServerAuthSession()
  if (!isBoundTeamAdmin && !canAccessAdminUsersSettings(status)) {
    redirect('/local/git')
  }

  return <AdminLayoutFrame>{children}</AdminLayoutFrame>
}
