import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { AuthCredentialsForm } from '@/components/auth/AuthCredentialsForm'
import { getServerAuthSession } from '@/lib/auth/server-session'
import { driverModeFromPathname, stripLocalPrefix } from '@/lib/git/route-mode'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Initialize Admin — Yggit',
  robots: { index: false, follow: false },
}

export default async function SetupPage({ searchParams }: { searchParams?: Promise<{ next?: string }> }) {
  const { status } = await getServerAuthSession()
  const sp = (await searchParams) || {}
  const isLocalTarget = driverModeFromPathname(sp.next) === 'local' || stripLocalPrefix(sp.next || '').startsWith('/admin')

  if (!status.needsSetup || !isLocalTarget) {
    const safeNext = sp.next && sp.next.startsWith('/') && !sp.next.startsWith('//') ? sp.next : '/git'
    redirect(status.user ? safeNext : `/login${sp.next ? `?next=${encodeURIComponent(sp.next)}` : ''}`)
  }

  return (
    <AuthCredentialsForm
      mode="setup"
      nextPath={sp.next}
      signetEnabled={status.signetEnabled}
      authEnabled={status.authEnabled}
      passwordLoginAvailable={status.passwordLoginAvailable}
    />
  )
}
