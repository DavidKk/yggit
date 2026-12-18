import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '编辑 Git 平台 OAuth — 重定向 — Yggit',
  description: '已迁移至独立的团队管理后台 /admin/oauth。',
}

export default async function SettingsOAuthDetailRedirectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/admin/oauth/${encodeURIComponent(decodeURIComponent(id))}`)
}
