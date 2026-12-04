import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: 'Admin Console — Users & Access — Yggit',
  description: 'Manage authentication gates, RBAC users/roles, and external login adapters.',
}

export default function LocalAdminRedirectPage() {
  redirect('/admin')
}
