/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentTraceDetailCard } from '@/components/dev/logs/AgentTraceDetailCard'
import { AgentRunInfoPopover } from '@/components/git/agent/AgentRunInfoPopover'
import { AgentSessionPopover } from '@/components/git/agent/AgentSessionPopover'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import {
  archiveStoredAgentSession,
  clearStoredAgentSessions,
  deriveAgentSessionTitle,
  listStoredAgentSessions,
  renameStoredAgentSession,
  restoreStoredAgentSession,
  upsertStoredAgentSession,
} from '@/lib/agent/session-history'
import * as clipboardMod from '@/lib/clipboard'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockCreateNewSession = jest.fn()
const mockSwitchSession = jest.fn()
const mockRenameSession = jest.fn()
const mockArchiveSession = jest.fn()
const mockRestoreSession = jest.fn()
const mockDeleteSession = jest.fn()
const mockNotifyInfo = jest.fn()

jest.mock('@/components/i18n/LocaleProvider', () => ({ useT: () => translateForLocale('zh') }))
jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), info: mockNotifyInfo, warn: jest.fn() }),
}))
jest.mock('@/components/dev/logs/TraceMarkdownView', () => ({
  TraceMarkdownView: ({ content }: { content: string }) => <div>{content}</div>,
  TraceJsonView: ({ code }: { code: string }) => <pre>{code}</pre>,
}))
jest.mock('@/components/sk', () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Button: ({ children, onClick, 'aria-label': ariaLabel }: { children: React.ReactNode; onClick?: () => void; 'aria-label'?: string }) => (
    <button type="button" onClick={onClick} aria-label={ariaLabel}>
      {children}
    </button>
  ),
  Modal: ({ open, title, children, footer }: { open: boolean; title: string; children?: React.ReactNode; footer?: React.ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <div>{title}</div>
        <div>{children}</div>
        <div>{footer}</div>
      </div>
    ) : null,
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
jest.mock('@base-ui/react/popover', () => {
  const PopoverContext = React.createContext<{ open: boolean; setOpen: (next: boolean) => void }>({
    open: false,
    setOpen: () => {},
  })
  return {
    Popover: {
      Root: ({ children, open: controlledOpen, onOpenChange }: { children: React.ReactNode; open?: boolean; onOpenChange?: (next: boolean) => void }) => {
        const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false)
        const open = controlledOpen ?? uncontrolledOpen
        const setOpen = (next: boolean) => {
          setUncontrolledOpen(next)
          onOpenChange?.(next)
        }
        return <PopoverContext.Provider value={{ open, setOpen }}>{children}</PopoverContext.Provider>
      },
      Trigger: ({ children, onClick, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) => {
        const { open, setOpen } = React.useContext(PopoverContext)
        return (
          <button
            type="button"
            {...rest}
            onClick={(e) => {
              onClick?.(e)
              setOpen(!open)
            }}
          >
            {children}
          </button>
        )
      },
      Portal: ({ children }: { children: React.ReactNode }) => {
        const { open } = React.useContext(PopoverContext)
        return open ? <>{children}</> : null
      },
      Positioner: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
      Popup: ({ children, className }: { children: React.ReactNode; className?: string }) => (
        <div role="dialog" className={className}>
          {children}
        </div>
      ),
    },
  }
})
jest.mock('@/lib/agent/agent-context', () => ({
  useAgent: () => ({
    sessionId: 'sess_active_1',
    messages: [{ id: 'u1', role: 'user', content: '当前超期 stash 有哪些', createdAt: 1 }],
    sessions: [
      {
        sessionId: 'sess_active_1',
        title: '当前超期 stash 有哪些',
        updatedAt: 200,
        messages: [{ id: 'u1', role: 'user', content: '当前超期 stash 有哪些', createdAt: 1 }],
        activeResultSummary: null,
      },
      {
        sessionId: 'sess_older_2',
        title: '排查未合入分支',
        updatedAt: 100,
        messages: [{ id: 'u2', role: 'user', content: '排查未合入分支', createdAt: 1 }],
        activeResultSummary: null,
      },
    ],
    createNewSession: mockCreateNewSession,
    switchSession: mockSwitchSession,
    renameSession: mockRenameSession,
    archiveSession: mockArchiveSession,
    restoreSession: mockRestoreSession,
    deleteSession: mockDeleteSession,
  }),
}))

describe('Agent Session Popover, Run Info Popover, and Vertical Trace Output', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    jest.clearAllMocks()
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

  it('archives, sorts, and restores project sessions in session-history store', () => {
    clearStoredAgentSessions('local:test_proj')
    expect(deriveAgentSessionTitle([{ id: 'm1', role: 'user', content: '  检查超过3个月的stash  ' }])).toBe('检查超过3个月的stash')
    upsertStoredAgentSession('local:test_proj', {
      sessionId: 'sess_1',
      title: 'First',
      updatedAt: 100,
      messages: [{ id: 'm1', role: 'user', content: 'First' }],
      activeResultSummary: null,
    })
    upsertStoredAgentSession('local:test_proj', {
      sessionId: 'sess_2',
      title: 'Second',
      updatedAt: 200,
      messages: [{ id: 'm2', role: 'user', content: 'Second' }],
      activeResultSummary: null,
    })
    const listed = listStoredAgentSessions('local:test_proj')
    expect(listed.map((s) => s.sessionId)).toEqual(['sess_2', 'sess_1'])

    const renamed = renameStoredAgentSession('local:test_proj', 'sess_1', '九月 Stash 清理')
    expect(renamed.find((s) => s.sessionId === 'sess_1')?.title).toBe('九月 Stash 清理')
    // Subsequent message updates must keep custom session title
    const afterUpdate = upsertStoredAgentSession('local:test_proj', {
      sessionId: 'sess_1',
      title: deriveAgentSessionTitle([{ id: 'm1', role: 'user', content: 'First prompt' }]),
      updatedAt: 300,
      messages: [{ id: 'm1', role: 'user', content: 'First prompt' }],
      activeResultSummary: null,
    })
    expect(afterUpdate.find((s) => s.sessionId === 'sess_1')?.title).toBe('九月 Stash 清理')

    // Archiving hides session from default active list without destroying it, and restore brings it back
    const afterArchive = archiveStoredAgentSession('local:test_proj', 'sess_1')
    expect(afterArchive.map((s) => s.sessionId)).toEqual(['sess_2'])
    expect(listStoredAgentSessions('local:test_proj', { includeArchived: true }).some((s) => s.sessionId === 'sess_1')).toBe(true)
    const { sessions: afterRestore } = restoreStoredAgentSession('local:test_proj', 'sess_1')
    expect(afterRestore.map((s) => s.sessionId)).toContain('sess_1')
  })

  it('opens Session Popover with header Copy/Rename/New (no Close), non-copying switchable row IDs, and Trash per row', async () => {
    const copySpy = jest.spyOn(clipboardMod, 'copyToClipboard').mockResolvedValue(true)

    act(() => {
      root.render(<AgentSessionPopover />)
    })

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="会话切换与 Session ID"]')
    expect(trigger).toBeTruthy()
    act(() => {
      trigger?.click()
    })

    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('sess_active_1')
    expect(dialog?.textContent).toContain('排查未合入分支')
    // No Close button in header
    expect(dialog?.querySelector('button[aria-label="关闭"]')).toBeNull()

    // Click Session ID text in header directly to copy
    const headerIdBtn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="复制 ID"]')
    act(() => {
      headerIdBtn?.click()
    })
    expect(copySpy).toHaveBeenCalledWith('sess_active_1')

    // Clicking the row sessionId text switches directly to that session (does not copy)
    const rowIdText = Array.from(dialog?.querySelectorAll('span') ?? []).find((el) => el.textContent === 'sess_older_2')
    expect(rowIdText).toBeTruthy()
    expect(rowIdText?.closest('button')).toBeNull()
    act(() => {
      rowIdText?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(mockSwitchSession).toHaveBeenCalledWith('sess_older_2')

    // Reopen and archive row via Archive icon -> triggers Undo toast restoring that session
    act(() => {
      trigger?.click()
    })
    const archiveRowBtn = host.querySelector<HTMLButtonElement>('button[aria-label="归档此会话: sess_older_2"]')
    act(() => {
      archiveRowBtn?.click()
    })
    expect(mockArchiveSession).toHaveBeenCalledWith('sess_older_2')
    expect(mockNotifyInfo).toHaveBeenCalledWith('已归档会话「排查未合入分支」', 6000, expect.objectContaining({ label: '撤销', onClick: expect.any(Function) }))
    const undoAction = mockNotifyInfo.mock.calls[0]?.[2] as { onClick?: () => void } | undefined
    undoAction?.onClick?.()
    expect(mockRestoreSession).toHaveBeenCalledWith('sess_older_2')

    // Rename session row via row pencil icon -> opens Modal dialog (zero list layout shift)
    expect(host.querySelector('button[aria-label="重命名当前会话"]')).toBeNull()
    const renameBtn = host.querySelector<HTMLButtonElement>('button[aria-label="重命名当前会话: sess_older_2"]')
    expect(renameBtn).toBeTruthy()
    act(() => {
      renameBtn?.click()
    })
    const renameInput = host.querySelector<HTMLInputElement>('input[aria-label="重命名当前会话"]')
    expect(renameInput).toBeTruthy()
    act(() => {
      if (renameInput) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(renameInput, '自定义会话名称')
        renameInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    const saveRenameBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === '保存')
    act(() => {
      saveRenameBtn?.click()
    })
    expect(mockRenameSession).toHaveBeenCalledWith('sess_older_2', '自定义会话名称')

    // Reopen popover: header only has Copy ID + New icon (no header Close, Trash, or Rename buttons)
    act(() => {
      trigger?.click()
    })
    expect(host.querySelector('button[aria-label="清理并删除此会话"]')).toBeNull()
    const newBtn = host.querySelector<HTMLButtonElement>('button[aria-label="新建空白会话"]')
    act(() => {
      newBtn?.click()
    })
    expect(mockCreateNewSession).toHaveBeenCalledTimes(1)
    copySpy.mockRestore()
  })

  it('opens Run Info Popover on click with individual Copy icon and Log page Link per identifier', () => {
    const copySpy = jest.spyOn(clipboardMod, 'copyToClipboard').mockResolvedValue(true)

    act(() => {
      root.render(<AgentRunInfoPopover sessionId="sess_abc" runId="run_xyz" traceId="tr_999" />)
    })

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="查看与复制 Session / Run / Trace ID"]')
    act(() => {
      trigger?.click()
    })

    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('会话 ID:sess_abc')
    expect(dialog?.textContent).toContain('运行 ID:run_xyz')
    expect(dialog?.textContent).toContain('Trace ID:tr_999')

    const copyRunBtn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="复制 ID: 运行 ID"]')
    act(() => {
      copyRunBtn?.click()
    })
    expect(copySpy).toHaveBeenCalledWith('run_xyz')

    const links = [...(dialog?.querySelectorAll<HTMLAnchorElement>('a') ?? [])].map((a) => a.getAttribute('href'))
    expect(links).toEqual(['/dev/logs/context?q=sess_abc', '/dev/logs/context?q=run_xyz', '/dev/logs/context?id=tr_999'])
    copySpy.mockRestore()
  })

  it('stacks Output and Visible Output vertically in AgentTraceDetailCard', () => {
    act(() => {
      root.render(
        <AgentTraceDetailCard
          copied={false}
          onCopyJson={jest.fn()}
          onClose={jest.fn()}
          trace={{
            id: 'trace_1',
            traceId: 'tr_stack_1',
            timestamp: 1000,
            durationMs: 120,
            status: 'success',
            provider: 'openai',
            model: 'gpt-4o',
            userPrompt: 'test',
            requestMessages: [],
            toolNames: [],
            matchedSkills: [],
            nativeToolCalls: [],
            fallbackToolCalls: [],
            toolExecutions: [],
            rawTurnOneContent: 'turn 1',
            visibleContent: 'visible answer',
          }}
        />
      )
    })

    expect(host.innerHTML).not.toContain('xl:grid-cols-2')
    expect(host.textContent).toContain('turn 1')
    expect(host.textContent).toContain('visible answer')
  })
})
