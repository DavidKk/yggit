import type { Metadata } from 'next'

import { DevLogsPageContent } from '@/components/dev/logs/DevLogsPageContent'

export const metadata: Metadata = {
  title: '操作与错误日志 · 开发者工具',
}

export default function DevLogsPage() {
  return <DevLogsPageContent section="operations" />
}
