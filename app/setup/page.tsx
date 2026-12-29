import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { AuthCredentialsForm } from '@/components/auth/AuthCredentialsForm'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: '初始化管理员 — Yggit',
  robots: { index: false, follow: false },
}

export default async function SetupPage({ searchParams }: { searchParams?: Promise<{ next?: string; debug?: string }> }) {
  const { status } = await getServerAuthSession()
  const sp = (await searchParams) || {}
  const isDebugPreview = process.env.NODE_ENV === 'development' && sp.debug === '1'
  const isLocalTarget =
    process.env.YGGIT_AUTH_REQUIRED === '1' || isDebugPreview || !sp.next || driverModeFromPathname(sp.next) === 'local' || stripLocalPrefix(sp.next || '').startsWith('/admin')
  const teamBinding = getClientTeamBindingStatus()

  if ((!status.needsSetup && !isDebugPreview) || !isLocalTarget) {
    const safeNext = sp.next && sp.next.startsWith('/') && !sp.next.startsWith('//') ? sp.next : '/local/git'
    redirect(teamBinding.connected || status.user ? safeNext : `/login${sp.next ? `?next=${encodeURIComponent(sp.next)}` : ''}`)
  }

  return (
    <AuthCredentialsForm
      mode="setup"
      nextPath={sp.next || (process.env.YGGIT_AUTH_REQUIRED === '1' ? '/git' : '/local/git')}
      teamServerOrigin={(!teamBinding.paused && teamBinding.serverOrigin) || (isDebugPreview ? 'http://localhost:9010' : undefined)}
      signetEnabled={status.signetEnabled}
      authEnabled={status.authEnabled}
      passwordLoginAvailable={status.passwordLoginAvailable || isDebugPreview}
    />
  )
}
