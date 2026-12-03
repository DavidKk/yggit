import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'

import { AgentSettingsPageContent } from '@/components/git/agent/settings/AgentSettingsPageContent'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { withDriverModePath } from '@/lib/git/route-mode'
import { driverModeFromPathname } from '@/lib/git/route-mode'

export const metadata: Metadata = {
  title: 'Users & Access — Settings — Yggit',
  description: 'Manage login protection, RBAC users and roles, and external authentication adapters.',
}

export default async function SettingsUsersPage() {
  const { status, pathname } = await getServerAuthSession()
  if (!canAccessAdminUsersSettings(status)) {
    redirect(withDriverModePath('/settings/models', driverModeFromPathname(pathname)))
  }

  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AgentSettingsPageContent section="users" />
    </Suspense>
  )
}
