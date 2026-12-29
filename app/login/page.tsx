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

export default async function LoginPage({ searchParams }: { searchParams?: Promise<{ next?: string }> }) {
  const { status } = await getServerAuthSession()
  const sp = (await searchParams) || {}
  const isLocalTarget = !sp.next || driverModeFromPathname(sp.next) === 'local' || stripLocalPrefix(sp.next || '').startsWith('/admin')
  const candidateBinding = getClientTeamBindingStatus()
  const teamBinding = candidateBinding.serverOrigin && !candidateBinding.paused ? candidateBinding : isLocalTarget ? candidateBinding : null

  if (teamBinding?.serverOrigin) {
    if (teamBinding.connected) {
      const safeNext = sp.next && sp.next.startsWith('/') && !sp.next.startsWith('//') ? sp.next : '/local/git'
      redirect(safeNext)
    }
    return <AuthCredentialsForm mode="login" nextPath={sp.next || '/local/git'} teamServerOrigin={teamBinding.serverOrigin} passwordLoginAvailable />
  }

  if (status.needsSetup && isLocalTarget) {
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
      signetEnabled={status.signetEnabled}
      authEnabled={status.authEnabled}
      passwordLoginAvailable={status.passwordLoginAvailable}
    />
  )
}
