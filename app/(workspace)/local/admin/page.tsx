import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: 'Team Settings Redirect — Yggit',
  description: 'Redirects legacy /local/admin routes to the unified /local/settings workspace.',
}

export default function LocalAdminRedirectPage() {
  redirect('/local/settings/users')
}
