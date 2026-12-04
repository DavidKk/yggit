/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentContextTracePanel } from '@/components/dev/logs/AgentContextTracePanel'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import type { AgentRunTrace } from '@/lib/agent/trace-logger'

const mockTraces: AgentRunTrace[] = [
  {
    id: 'trace_run_1',
    traceId: 'tr_trace_alpha',
    sessionId: 'sess_alpha',
    runId: 'run_mx8izv01_q73tix',
    timestamp: 1700000000000,
    durationMs: 240,
    provider: 'browser-ai',
    model: 'gemini-nano',
    status: 'success',
    userPrompt: '找出已经合并到 master 的分支',
    requestMessages: [],
    matchedSkills: [],
    toolNames: ['get_merged_branches'],
    nativeToolCalls: [],
    fallbackToolCalls: [],
    toolExecutions: [],
    rawTurnOneContent: '',
    visibleContent: 'Listed merged branches cleanly.',
  },
  {
    id: 'trace_run_2',
    traceId: 'tr_trace_beta',
    sessionId: 'sess_beta',
    runId: 'run_other_2',
    timestamp: 1700000001000,
    durationMs: 180,
    provider: 'openai',
    model: 'gpt-4o',
    status: 'success',
    userPrompt: '检查未合入分支',
    requestMessages: [],
    matchedSkills: [],
    toolNames: ['get_unmerged_branches'],
    nativeToolCalls: [],
    fallbackToolCalls: [],
    toolExecutions: [],
    rawTurnOneContent: '',
    visibleContent: 'Listed unmerged branches cleanly.',
  },
]

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

jest.mock('@/components/git/gitHighlight', () => ({
  highlightGitCodeHtml: async (code: string) => `<pre><code>${code}</code></pre>`,
  renderMarkdownWithHighlight: async (md: string) => md,
}))

jest.mock('@/lib/agent/trace-logger', () => ({
  getMemoryAgentTraces: () => mockTraces,
  loadPersistedAgentTraces: async () => mockTraces,
  subscribeAgentTraces: () => () => {},
  clearAllAgentTraces: async () => {},
}))

describe('AgentContextTracePanel single-match auto-selection and ID filtering', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.history.replaceState(null, '', '/dev/logs/context?q=run_mx8izv01_q73tix')
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    window.history.replaceState(null, '', '/dev/logs/context')
  })

  const renderPanel = async () => {
    await act(async () => {
      root.render(
        <ThemeProvider>
          <LocaleProvider initialLocale="zh">
            <NotificationProvider>
              <AgentContextTracePanel title="Agent 日志" desc="上下文排查" />
            </NotificationProvider>
          </LocaleProvider>
        </ThemeProvider>
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('auto-selects the lone matching trace from ?q=run_... URL query and advertises Trace/Run/Session ID search', async () => {
    await renderPanel()

    const searchInput = host.querySelector<HTMLInputElement>('input')
    expect(searchInput?.value).toBe('run_mx8izv01_q73tix')
    expect(searchInput?.getAttribute('placeholder')).toContain('Trace/Run/Session ID')

    // Detail card opens automatically for the single match
    expect(host.textContent).toContain('Listed merged branches cleanly.')
    expect(host.textContent).toContain('tr_trace_alpha')
    expect(host.textContent).toContain('sess_alpha')

    // Closing the detail card keeps it closed instead of re-opening on the same 1-item filter
    const closeBtn = host.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')
    expect(closeBtn).toBeTruthy()
    await act(async () => {
      closeBtn?.click()
    })
    expect(host.textContent).not.toContain('Listed merged branches cleanly.')
  })

  it('filters by traceId / sessionId / runId from search input and auto-selects when narrowed to one item', async () => {
    window.history.replaceState(null, '', '/dev/logs/context')
    await renderPanel()

    const searchInput = host.querySelector<HTMLInputElement>('input')
    expect(searchInput).toBeTruthy()

    await act(async () => {
      if (searchInput) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(searchInput, 'sess_beta')
        searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    expect(host.textContent).toContain('Listed unmerged branches cleanly.')

    await act(async () => {
      if (searchInput) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(searchInput, 'tr_trace_alpha')
        searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    expect(host.textContent).toContain('Listed merged branches cleanly.')
  })
})
