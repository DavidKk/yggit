import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'

import { AdminPageContent } from '@/components/admin/AdminPageContent'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { driverModeFromPathname, withDriverModePath } from '@/lib/git/route-mode'

export const metadata: Metadata = {
  title: 'Admin Console — Users & Access — Yggit',
  description: 'Manage authentication gates, RBAC users/roles, and external login adapters.',
}

export default async function AdminPage() {
  const { status, pathname } = await getServerAuthSession()
  if (!canAccessAdminUsersSettings(status)) {
    redirect(withDriverModePath('/git', driverModeFromPathname(pathname)))
  }

  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AdminPageContent section="users" />
    </Suspense>
  )
}
