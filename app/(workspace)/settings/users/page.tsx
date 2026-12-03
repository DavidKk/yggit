import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { getServerAuthSession } from '@/lib/auth/server-session'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { driverModeFromPathname, withDriverModePath } from '@/lib/git/route-mode'

export const metadata: Metadata = {
  title: 'Admin Redirect — Yggit',
  description: 'Redirects legacy /settings/users traffic to the standalone Admin Console.',
}

export default async function SettingsUsersPage() {
  const { status, pathname } = await getServerAuthSession()
  const mode = driverModeFromPathname(pathname)
  if (!canAccessAdminUsersSettings(status)) {
    redirect(withDriverModePath('/settings/models', mode))
  }
  redirect(withDriverModePath('/admin', mode))
}
