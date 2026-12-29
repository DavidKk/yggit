import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { AuthCredentialsForm } from '@/components/auth/AuthCredentialsForm'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'
import { getClientTeamBindingStatus } from '@/services/team/client-binding'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: '登录 — Yggit',
  robots: { index: false, follow: false },
}

export default async function LoginPage({ searchParams }: { searchParams?: Promise<{ next?: string; mode?: string; teamOrigin?: string }> }) {
  const { status } = await getServerAuthSession()
  const sp = (await searchParams) || {}
  const isExplicitEdgeTeam = sp.mode === 'edge'
  const isEdgeNextPath = Boolean(sp.next && driverModeFromPathname(sp.next) === 'edge' && !stripLocalPrefix(sp.next).startsWith('/admin'))

  if (isExplicitEdgeTeam || (isEdgeNextPath && sp.teamOrigin)) {
    return <AuthCredentialsForm mode="login" nextPath={sp.next || '/git'} teamServerOrigin={sp.teamOrigin} edgeTeamMode passwordLoginAvailable />
  }

  const isLocalTarget = !sp.next || driverModeFromPathname(sp.next) === 'local' || stripLocalPrefix(sp.next || '').startsWith('/admin')
  const allowSetup = isLocalTarget || process.env.YGGIT_AUTH_REQUIRED === '1'
  const candidateBinding = getClientTeamBindingStatus()
  const teamBinding =
    candidateBinding.serverOrigin && !candidateBinding.paused && !isEdgeNextPath
      ? candidateBinding
      : process.env.YGGIT_AUTH_REQUIRED !== '1' && isLocalTarget
        ? candidateBinding
        : null

  if (teamBinding?.serverOrigin) {
    if (teamBinding.connected) {
      const safeNext = sp.next && sp.next.startsWith('/') && !sp.next.startsWith('//') ? sp.next : '/local/git'
      redirect(safeNext)
    }
    return <AuthCredentialsForm mode="login" nextPath={sp.next || '/local/git'} teamServerOrigin={teamBinding.serverOrigin} passwordLoginAvailable />
  }

  if (status.needsSetup && allowSetup) {
    const nextSuffix = sp.next ? `?next=${encodeURIComponent(sp.next)}` : ''
    redirect(`/setup${nextSuffix}`)
  }
  if (status.user) {
    const safeNext = sp.next && sp.next.startsWith('/') && !sp.next.startsWith('//') ? sp.next : '/git'
    redirect(safeNext)
  }

  return (
    <AuthCredentialsForm
      mode="login"
      nextPath={sp.next}
      edgeTeamMode={isEdgeNextPath && process.env.YGGIT_AUTH_REQUIRED !== '1'}
      signetEnabled={status.signetEnabled}
      authEnabled={status.authEnabled}
      passwordLoginAvailable={status.passwordLoginAvailable}
    />
  )
}
