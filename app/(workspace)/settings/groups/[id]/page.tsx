import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '编辑分组 — 重定向 — Yggit',
  description: '已迁移至独立的团队管理后台 /admin/groups。',
}

export default async function SettingsGroupDetailRedirectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/admin/groups/${encodeURIComponent(decodeURIComponent(id))}`)
}
