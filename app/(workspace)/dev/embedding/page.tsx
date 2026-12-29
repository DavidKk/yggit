import type { Metadata } from 'next'

import { DevEmbeddingPlayground } from '@/components/dev/ai/embedding/DevEmbeddingPlayground'

export const metadata: Metadata = {
  title: 'Tool Retrieval & Embedding Playground · Dev Tools',
}

export default function DevEmbeddingPage() {
  return <DevEmbeddingPlayground />
}
