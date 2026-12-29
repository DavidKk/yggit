/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentMessageSpotlightButton } from '@/components/git/agent/AgentMessageSpotlightButton'
import { sanitizeMessagesForStorage } from '@/lib/agent/chat-storage'
import { compactHistoryForModel } from '@/lib/agent/context-compaction'
import { SpotlightProvider, useSpotlight } from '@/lib/agent/spotlight-context'
import type { AgentChatMessage } from '@/lib/agent/types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/components/sk', () => ({
  Tooltip: ({ children, content }: { children: React.ReactNode; content: string }) => <div data-tooltip={content}>{children}</div>,
}))

describe('Agent message spotlight persistence and replay button', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('preserves spotlight snapshots in storage sanitization while stripping them before model compaction', () => {
    const sampleMsg: AgentChatMessage = {
      id: 'msg-1',
      role: 'assistant',
      content: 'Found 2 matching hotfix branches.',
      spotlightRepo: '/tmp/repo-a',
      spotlightTargets: [{ hash: 'abc1234', shortHash: 'abc1234', role: 'primary', evidenceGrade: 'Fact', reason: 'Merge commit' }],
      sidebarSpotlightTargets: [
        { section: 'local', id: 'hotfix/a', role: 'primary', evidenceGrade: 'Fact', reason: 'Merged into test' },
        { section: 'remote', id: 'origin/hotfix/b', role: 'related', evidenceGrade: 'Fact', reason: 'Merged into test' },
      ],
    }

    const stored = sanitizeMessagesForStorage([sampleMsg])
    expect(stored[0].spotlightRepo).toBe('/tmp/repo-a')
    expect(stored[0].spotlightTargets).toHaveLength(1)
    expect(stored[0].sidebarSpotlightTargets).toHaveLength(2)

    const compacted = compactHistoryForModel([sampleMsg], 'compact')
    expect(compacted).toHaveLength(1)
    expect(compacted[0].spotlightRepo).toBeUndefined()
    expect(compacted[0].spotlightTargets).toBeUndefined()
    expect(compacted[0].sidebarSpotlightTargets).toBeUndefined()
  })

  it('toggles message spotlight highlights on/off and switches project when activeRepo differs', async () => {
    const message: AgentChatMessage = {
      id: 'msg-2',
      role: 'assistant',
      content: 'Listed branches.',
      spotlightRepo: '/tmp/repo-a',
      spotlightTargets: [{ hash: 'f4f37308abcdef', shortHash: 'f4f37308', role: 'primary', evidenceGrade: 'Fact', reason: 'HEAD' }],
      sidebarSpotlightTargets: [
        { section: 'remote', id: 'origin/hotfix/r1', role: 'related', evidenceGrade: 'Fact', reason: 'Hotfix' },
        { section: 'local', id: 'hotfix/l1', role: 'primary', evidenceGrade: 'Fact', reason: 'Hotfix' },
      ],
    }

    let sidebarCount = 0
    const onLocate = jest.fn()

    function Probe({ activeRepo }: { activeRepo?: string }) {
      const ctx = useSpotlight()
      sidebarCount = ctx.sidebarTargets?.length ?? 0
      React.useEffect(() => ctx.registerSidebarLocateHandler?.(onLocate), [ctx])
      return <AgentMessageSpotlightButton message={message} activeRepo={activeRepo} variant="action" />
    }

    window.history.replaceState(null, '', '/local/git')

    await act(async () => {
      root.render(
        <SpotlightProvider>
          <Probe activeRepo="/tmp/repo-a" />
        </SpotlightProvider>
      )
    })

    const btn = host.querySelector('button')
    expect(btn).not.toBeNull()
    expect(btn?.textContent?.trim()).toBe('')
    expect(btn?.disabled).toBe(false)
    expect(btn?.getAttribute('aria-pressed')).toBe('false')
    expect(sidebarCount).toBe(0)

    await act(async () => {
      btn?.click()
    })

    expect(sidebarCount).toBe(2)
    expect(btn?.getAttribute('aria-pressed')).toBe('true')
    expect(onLocate).toHaveBeenCalledWith('local', 'hotfix/l1')

    await act(async () => {
      btn?.click()
    })

    expect(sidebarCount).toBe(0)
    expect(btn?.getAttribute('aria-pressed')).toBe('false')

    const openEvents: Array<{ target: string; locate?: string }> = []
    const onOpenProject = (e: Event) => openEvents.push((e as CustomEvent<{ target: string; locate?: string }>).detail)
    window.addEventListener('yggit:open_project', onOpenProject)

    await act(async () => {
      root.render(
        <SpotlightProvider>
          <Probe activeRepo="/tmp/repo-b" />
        </SpotlightProvider>
      )
    })

    const switchBtn = host.querySelector('button')
    expect(switchBtn?.disabled).toBe(false)
    expect(switchBtn?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => {
      switchBtn?.click()
    })
    window.removeEventListener('yggit:open_project', onOpenProject)
    expect(openEvents).toEqual([{ target: '/tmp/repo-a', locate: 'f4f37308abcdef', spotlight: true }])
  })
})
