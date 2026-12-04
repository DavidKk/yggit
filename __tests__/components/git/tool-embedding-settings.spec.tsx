/** @jest-environment jsdom */
import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mockNotify = {
  success: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
}

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => {
    const map: Record<string, string> = {
      'gitAgent.toolEmbeddingTitle': 'Tool Semantic Retrieval',
      'gitAgent.toolEmbeddingEnableLabel': 'Enable semantic tool retrieval',
      'gitAgent.toolEmbeddingDownloadBtn': 'Download (~98 MB)',
      'gitAgent.toolEmbeddingEnableCachedBtn': 'Enable',
      'gitAgent.toolEmbeddingClearBtn': 'Clear Cache',
      'gitAgent.toolEmbeddingDownloadSuccess': 'Tool Embedding model is ready for hybrid semantic retrieval.',
      'gitAgent.toolEmbeddingDownloadFailed': 'Failed to load Tool Embedding model. Falling back to L0 BM25.',
      'gitAgent.toolEmbeddingClearSuccess': 'Cleared Tool Embedding cache ({count} files removed).',
    }
    return map[key] || ''
  },
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => mockNotify,
}))

const mockEnsure = jest.fn()
const mockClearStorage = jest.fn()
const mockInspectCache = jest.fn()

jest.mock('@/lib/agent/tool-embedding-client', () => ({
  TOOL_EMBEDDING_DOWNLOAD_ID: 'browser-local:granite-97m-r2-q8',
  ensureToolEmbeddingModel: (...args: unknown[]) => mockEnsure(...args),
  clearToolEmbeddingStorage: (...args: unknown[]) => mockClearStorage(...args),
}))

jest.mock('@/lib/agent/tool-embedding-cache', () => {
  const actual = jest.requireActual('@/lib/agent/tool-embedding-cache')
  return {
    ...actual,
    inspectToolEmbeddingModelCache: (...args: unknown[]) => mockInspectCache(...args),
  }
})

import { ToolEmbeddingSettingsCard } from '@/components/git/agent/settings/ToolEmbeddingSettingsCard'

describe('ToolEmbeddingSettingsCard', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    localStorage.clear()
    jest.clearAllMocks()
    mockInspectCache.mockResolvedValue({ supported: true, fileCount: 0, bytes: 0 })
    mockClearStorage.mockResolvedValue(3)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root.render(<ToolEmbeddingSettingsCard />)
    })
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('downloads and enables built-in embedding cleanly, and saves optional mirror URL', async () => {
    const mirrorInput = host.querySelector('#tool-embedding-mirror-url') as HTMLInputElement
    expect(mirrorInput).toBeTruthy()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(mirrorInput, 'https://hf-mirror.com')
      mirrorInput.dispatchEvent(new Event('input', { bubbles: true }))
      mirrorInput.dispatchEvent(new Event('change', { bubbles: true }))
      mirrorInput.dispatchEvent(new Event('blur', { bubbles: true }))
    })

    mockEnsure.mockImplementation(async (opts?: { onProgress?: (phase: 'downloading' | 'preparing' | 'ready', pct?: number) => void }) => {
      opts?.onProgress?.('downloading', 55)
      localStorage.setItem('yggit.tool-embedding.ready', 'granite-97m-r2-q8')
    })
    mockInspectCache.mockResolvedValue({ supported: true, fileCount: 4, bytes: 98 * 1024 * 1024 })

    const downloadBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Download (~98 MB)'))!
    await act(async () => {
      downloadBtn.click()
    })

    expect(mockEnsure).toHaveBeenCalledWith(expect.objectContaining({ mirrorUrl: 'https://hf-mirror.com' }))
    expect(localStorage.getItem('yggit.tool-embedding.enabled')).toBe('true')
    expect(mockNotify.success).toHaveBeenCalledWith('Tool Embedding model is ready for hybrid semantic retrieval.')

    const clearBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Clear Cache'))!
    mockInspectCache.mockResolvedValue({ supported: true, fileCount: 0, bytes: 0 })
    await act(async () => {
      clearBtn.click()
    })
    expect(mockClearStorage).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('yggit.tool-embedding.enabled')).toBe('false')
    expect(mockNotify.success).toHaveBeenCalledWith('Cleared Tool Embedding cache (3 files removed).')
  })

  it('rolls back cleanly to L0 fallback when model download fails', async () => {
    mockEnsure.mockRejectedValue(new Error('network timeout'))
    const toggle = host.querySelector('[role="switch"]') as HTMLButtonElement
    await act(async () => {
      toggle.click()
    })
    expect(localStorage.getItem('yggit.tool-embedding.enabled')).toBe('false')
    expect(mockNotify.error).toHaveBeenCalledWith('Failed to load Tool Embedding model. Falling back to L0 BM25.')
  })
})
