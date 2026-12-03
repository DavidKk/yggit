/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentTraceDetailCard } from '@/components/dev/logs/AgentTraceDetailCard'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import type { AgentRunTrace } from '@/lib/agent/trace-logger'

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

jest.mock('@/components/git/gitHighlight', () => ({
  highlightGitCodeHtml: async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`,
  renderMarkdownWithHighlight: async (md: string) => md,
}))

describe('AgentTraceDetailCard Cmd+A code-block scoping', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    window.getSelection()?.removeAllRanges()
  })

  it('scopes Meta+A / Ctrl+A selection exclusively inside the active code block instead of outer DOM', async () => {
    const trace: AgentRunTrace = {
      id: 'trace_1',
      traceId: 'trace_1',
      timestamp: Date.now(),
      durationMs: 120,
      provider: 'openai',
      model: 'gpt-4o-mini',
      status: 'success',
      userPrompt: 'OUTSIDE_PROMPT_TEXT_DO_NOT_SELECT',
      matchedSkills: [],
      toolNames: ['run_git_command'],
      nativeToolCalls: [{ name: 'run_git_command', arguments: '{"args":["stash","list"]}' }],
      fallbackToolCalls: [],
      toolExecutions: [
        {
          name: 'run_git_command',
          args: { args: ['stash', 'list'] },
          ok: true,
          outputPreview: '{"stashes":["stash@{0}"]}',
          durationMs: 25,
        },
      ],
      rawTurnOneContent: '```json\n{"ok":true}\n```',
      visibleContent: 'Done',
      requestMessages: [{ role: 'user', content: 'OUTSIDE_MESSAGE_CONTENT' }],
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <ThemeProvider initialTheme="light" initialPreference="light">
            <NotificationProvider>
              <div>
                <p id="outside-banner">OUTSIDE_PAGE_TEXT</p>
                <AgentTraceDetailCard trace={trace} copied={false} onCopyJson={() => {}} onClose={() => {}} />
              </div>
            </NotificationProvider>
          </ThemeProvider>
        </LocaleProvider>
      )
    })

    const codeScopes = Array.from(host.querySelectorAll('[data-code-scope="true"]')) as HTMLElement[]
    expect(codeScopes.length).toBeGreaterThanOrEqual(2)

    const targetCodePre = codeScopes[0].querySelector('pre') ?? codeScopes[0]
    await act(async () => {
      targetCodePre.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      codeScopes[0].focus()
      const ev = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })
      targetCodePre.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(true)
    })

    const selectedText = window.getSelection()?.toString() || ''
    expect(selectedText).toContain('stash')
    expect(selectedText).not.toContain('OUTSIDE_PAGE_TEXT')
    expect(selectedText).not.toContain('OUTSIDE_PROMPT_TEXT_DO_NOT_SELECT')

    const msgScopes = Array.from(host.querySelectorAll('[data-message-scope="true"]')) as HTMLElement[]
    const expandedMsgScope = msgScopes.find((el) => el.textContent?.includes('OUTSIDE_MESSAGE_CONTENT'))
    expect(expandedMsgScope).toBeDefined()
    await act(async () => {
      expandedMsgScope!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      expandedMsgScope!.focus()
      const msgEv = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })
      expandedMsgScope!.dispatchEvent(msgEv)
      expect(msgEv.defaultPrevented).toBe(true)
    })

    const msgSelectedText = window.getSelection()?.toString() || ''
    expect(msgSelectedText).toContain('OUTSIDE_MESSAGE_CONTENT')
    expect(msgSelectedText).not.toContain('OUTSIDE_PAGE_TEXT')
    expect(msgSelectedText).not.toContain('OUTSIDE_PROMPT_TEXT_DO_NOT_SELECT')
  })
})
