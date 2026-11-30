import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { AuthCredentialsForm } from '@/components/auth/AuthCredentialsForm'
import { getServerAuthSession } from '@/lib/auth/server-session'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Initialize Admin — Yggit',
  robots: { index: false, follow: false },
}

export default async function SetupPage() {
  const { status } = await getServerAuthSession()

  if (!status.needsSetup && status.storageAvailable) {
    redirect(status.user ? '/git' : '/login')
  }

  return <AuthCredentialsForm mode="setup" storageUnavailable={!status.storageAvailable} />
}
