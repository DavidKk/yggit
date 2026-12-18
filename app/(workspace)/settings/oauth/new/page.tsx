import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '新增 Git 平台 OAuth — 重定向 — Yggit',
  description: '已迁移至独立的团队管理后台 /admin/oauth/new。',
}

export default function SettingsOAuthNewRedirectPage() {
  redirect('/admin/oauth/new')
}
