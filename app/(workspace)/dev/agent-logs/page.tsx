import type { Metadata } from 'next'

import { DevLogsPageContent } from '@/components/dev/logs/DevLogsPageContent'

export const metadata: Metadata = {
  title: 'Agent 上下文追踪 · 开发者工具',
}

export default function DevAgentLogsPage() {
  return <DevLogsPageContent section="context" />
}
