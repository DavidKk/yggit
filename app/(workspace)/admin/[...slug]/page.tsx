import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { Suspense } from 'react'

import { AdminConsolePageContent } from '@/components/admin/AdminConsolePageContent'
import type { AdminSectionKey } from '@/components/admin/AdminSideNav'

export const metadata: Metadata = {
  title: '团队管理 — Yggit',
  description: '集中管理团队成员、分组、统一 AI 模型、Git 平台 OAuth 与 MR 治理规范。',
}

const ALLOWED_SECTIONS = new Set<AdminSectionKey>(['users', 'groups', 'models', 'oauth', 'skills', 'workspaces', 'governance'])

export default async function AdminConsoleSubPage({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await params
  if (!Array.isArray(slug) || slug.length === 0) {
    redirect('/admin/users')
  }

  const rawSection = decodeURIComponent(slug[0] || '') as AdminSectionKey
  if (!ALLOWED_SECTIONS.has(rawSection)) {
    notFound()
  }

  const itemId = slug[1] ? decodeURIComponent(slug[1]) : undefined
  const subView = slug[2] ? decodeURIComponent(slug[2]) : undefined

  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AdminConsolePageContent section={rawSection} itemId={itemId} subView={subView} />
    </Suspense>
  )
}
