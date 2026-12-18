import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

export const metadata: Metadata = {
  title: '设置 — Yggit',
  description: '配置团队管理、模型接入、隐私脱敏及系统偏好',
}

const VALID_SETTINGS_TABS = new Set([
  'team',
  'users',
  'groups',
  'oauth',
  'governance',
  'models',
  'prompts',
  'skills',
  'workdesk',
  'mcp',
  'privacy',
  'permissions',
  'auth',
  'storage',
  'general',
  'menus',
  'about',
])

interface Props {
  searchParams?: Promise<{ tab?: string; [key: string]: string | undefined }>
}

export default async function LocalSettingsPage({ searchParams }: Props) {
  const search = (await searchParams) || {}
  const tab = search.tab

  if (tab && VALID_SETTINGS_TABS.has(tab)) {
    redirect(`/local/settings/${tab}`)
  }

  redirect('/local/settings/models')
}
