import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'

import { AdminConsolePageContent } from '@/components/admin/AdminConsolePageContent'

export const metadata: Metadata = {
  title: '团队管理 — Yggit',
  description: '集中管理团队成员、分组、统一 AI 模型、Git 平台 OAuth 与 MR 治理规范。',
}

const ALLOWED_SECTIONS = new Set(['users', 'groups', 'models', 'oauth', 'skills', 'workspaces', 'governance'])

interface Props {
  searchParams?: Promise<{ tab?: string; [key: string]: string | undefined }>
}

export default async function AdminRootPage({ searchParams }: Props) {
  const search = (await searchParams) || {}
  const tab = search.tab

  if (tab && ALLOWED_SECTIONS.has(tab)) {
    redirect(`/admin/${tab}`)
  }

  return (
    <Suspense fallback={<div className="h-full w-full bg-paper" />}>
      <AdminConsolePageContent section="users" />
    </Suspense>
  )
}
