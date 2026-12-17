import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'

import { AdminPageContent } from '@/components/admin/AdminPageContent'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { withDriverModePath } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const metadata: Metadata = {
  title: 'Admin Console — Team Governance & Access — Yggit',
  description: 'Manage team members, unified AI & pgvector gateway, Git platform OAuth apps, and governance rules.',
}

export default async function AdminPage() {
  // Edge-only cloud builds have no server Admin Console.
  if (withDriverModePath('/admin', 'local') !== '/local/admin') {
    redirect('/git')
  }

  const { status } = await getServerAuthSession()
  const teamBinding = getClientTeamBindingStatus()
  const isBoundTeamAdmin = Boolean(teamBinding.connected && teamBinding.user?.role === 'admin')

  if (!isBoundTeamAdmin && !canAccessAdminUsersSettings(status)) {
    redirect('/local/git')
  }

  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AdminPageContent section="users" />
    </Suspense>
  )
}
