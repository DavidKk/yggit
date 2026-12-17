import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: 'Team Settings Redirect — Yggit',
  description: 'Redirects legacy /admin routes to the unified /local/settings workspace.',
}

const ALLOWED_SECTIONS = new Set(['users', 'groups', 'models', 'oauth', 'skills', 'governance'])

interface Props {
  searchParams?: Promise<{ tab?: string; [key: string]: string | undefined }>
}

export default async function AdminRootRedirectPage({ searchParams }: Props) {
  const search = (await searchParams) || {}
  const tab = search.tab

  if (tab && ALLOWED_SECTIONS.has(tab)) {
    redirect(`/local/settings/${tab}`)
  }

  redirect('/local/settings/users')
}
