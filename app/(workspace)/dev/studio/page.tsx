import { notFound } from 'next/navigation'

import { StudioEditorView, StudioShell } from '@/components/homepage/HomepageDevStudio'

export const metadata = {
  title: '动效与风场编辑器 · 开发者工具',
  description: '世界树动效工坊与风场调试（仅在本地开发模式可用）',
}

export default function DevStudioPage() {
  if (process.env.NODE_ENV !== 'development') {
    notFound()
  }

  return (
    <StudioShell>
      <StudioEditorView />
    </StudioShell>
  )
}
