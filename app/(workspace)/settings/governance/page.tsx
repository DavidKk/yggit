import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '团队治理 — 重定向 — Yggit',
  description: '已迁移至独立的团队管理后台 /admin/governance。',
}

export default function SettingsGovernanceRedirectPage() {
  redirect('/admin/governance')
}
