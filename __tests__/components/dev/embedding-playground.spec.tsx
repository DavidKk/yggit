/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => () => '',
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  }),
}))

jest.mock('@/components/workdesk/WorkdeskHeaderSwitcher', () => ({
  WorkdeskHeaderSwitcher: () => <div data-testid="workdesk-switcher" />,
}))

jest.mock('@/components/theme/ThemeSwitcher', () => ({
  ThemeSwitcher: () => null,
}))

jest.mock('@/components/i18n/LocaleSwitcher', () => ({
  LocaleSwitcher: () => null,
}))

jest.mock('@/lib/agent/tool-embedding-client', () => ({
  TOOL_EMBEDDING_DOWNLOAD_ID: 'browser-local:granite-97m-r2-q8',
  ensureToolEmbeddingModel: jest.fn(),
  clearToolEmbeddingStorage: jest.fn().mockResolvedValue(0),
  embedTextsInWorker: jest.fn().mockResolvedValue(null),
}))

import { DevEmbeddingPlayground } from '@/components/dev/ai/embedding/DevEmbeddingPlayground'

describe('DevEmbeddingPlayground', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    localStorage.clear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root.render(<DevEmbeddingPlayground />)
    })
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('evaluates preset queries and runs full 10-case L0 benchmark cleanly', async () => {
    expect(host.textContent).toContain('Tool Embedding & BM25 Retrieval Playground')
    expect(host.textContent).toContain('yggit_cherry_pick_commit')

    const batchBtn = Array.from(host.querySelectorAll('button')).find((b) => b.getAttribute('aria-label')?.includes('Run All 10 Presets'))!
    expect(batchBtn).toBeTruthy()
    await act(async () => {
      batchBtn.click()
    })

    expect(host.textContent).toContain('10/10')
    expect(host.textContent).toContain('mcp_jira_search_issues')

    const devNav = host.querySelector('aside[aria-label="Developer Navigation"]')
    expect(devNav).not.toBeNull()
    expect(devNav?.querySelectorAll('span[role="separator"]').length).toBe(2)
    expect(devNav?.querySelector('a[href="/dev/logs"]')).not.toBeNull()
    expect(devNav?.querySelector('a[href="/dev/agent-logs"]')).not.toBeNull()
    expect(devNav?.querySelector('a[href="/dev/embedding"]')).not.toBeNull()
    expect(devNav?.querySelector('a[href="/dev/studio"]')).not.toBeNull()
    expect(devNav?.querySelector('a[href="/dev/assets"]')).not.toBeNull()
    expect(devNav?.querySelector('a[href="/settings/about"]')).not.toBeNull()
  })
})
