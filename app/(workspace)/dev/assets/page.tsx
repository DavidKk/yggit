import { notFound } from 'next/navigation'

import { StudioAssetsView, StudioShell } from '@/components/homepage/HomepageDevStudio'

export const metadata = {
  title: '官网核心图层与资产管理 · 开发者工具',
  description: '世界树官网图层与静态资产检视（仅在本地开发模式可用）',
}

export default function DevAssetsPage() {
  if (process.env.NODE_ENV !== 'development') {
    notFound()
  }

  return (
    <StudioShell>
      <StudioAssetsView />
    </StudioShell>
  )
}
