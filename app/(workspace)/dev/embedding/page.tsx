import type { Metadata } from 'next'

import { DevEmbeddingPlayground } from '@/components/dev/ai/embedding/DevEmbeddingPlayground'

export const metadata: Metadata = {
  title: '工具检索与 Embedding 测试台 · 开发者工具',
}

export default function DevEmbeddingPage() {
  return <DevEmbeddingPlayground />
}
