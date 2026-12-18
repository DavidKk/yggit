import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '团队管理 — Yggit',
  description: '重定向至团队管理后台 /admin。',
}

export default function LocalAdminRedirectPage() {
  redirect('/admin/users')
}
