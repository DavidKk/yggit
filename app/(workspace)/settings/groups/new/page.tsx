import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '新建分组 — 重定向 — Yggit',
  description: '已迁移至独立的团队管理后台 /admin/groups/new。',
}

export default function SettingsGroupNewRedirectPage() {
  redirect('/admin/groups/new')
}
