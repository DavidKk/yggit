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
const mockShowUndo = jest.fn()

jest.mock('@/components/i18n/LocaleProvider', () => ({ useT: () => translateForLocale('zh') }))
jest.mock('@/components/undo-toast/UndoToastProvider', () => ({
  useUndoToast: () => ({ showUndo: mockShowUndo, dismissUndo: jest.fn() }),
}))
jest.mock('@/components/dev/logs/TraceMarkdownView', () => ({
  TraceMarkdownView: ({ content }: { content: string }) => <div>{content}</div>,
  TraceJsonView: ({ code }: { code: string }) => <pre>{code}</pre>,
}))
jest.mock('@/components/sk', () => ({
  ...jest.requireActual('@/components/sk/TextInput'),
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
  Spinner: ({ className }: { className?: string }) => <span data-testid="session-spinner" className={className} aria-hidden="true" />,
  Tooltip: ({ children, content, placement, suppressed }: { children: React.ReactNode; content?: React.ReactNode; placement?: string; suppressed?: boolean }) => (
    <span data-tooltip-content={typeof content === 'string' ? content : undefined} data-tooltip-placement={placement} data-tooltip-suppressed={String(Boolean(suppressed))}>
      {children}
    </span>
  ),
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
const defaultAgentState = {
  sessionId: 'sess_active_1',
  isProcessing: false,
  messages: [{ id: 'u1', role: 'user' as const, content: '当前超期 stash 有哪些', createdAt: 1 }],
  sessions: [
    {
      sessionId: 'sess_active_1',
      title: '当前超期 stash 有哪些',
      updatedAt: 200,
      messages: [{ id: 'u1', role: 'user' as const, content: '当前超期 stash 有哪些', createdAt: 1 }],
      activeResultSummary: null,
    },
    {
      sessionId: 'sess_older_2',
      title: '排查未合入分支',
      updatedAt: 100,
      messages: [{ id: 'u2', role: 'user' as const, content: '排查未合入分支', createdAt: 1 }],
      activeResultSummary: null,
    },
  ],
  createNewSession: mockCreateNewSession,
  switchSession: mockSwitchSession,
  renameSession: mockRenameSession,
  archiveSession: mockArchiveSession,
  restoreSession: mockRestoreSession,
  deleteSession: mockDeleteSession,
}

let mockAgentState: {
  sessionId: string
  isProcessing: boolean
  messages: Array<{ id: string; role: 'user' | 'assistant'; content: string; createdAt?: number; isStreaming?: boolean }>
  sessions: Array<{
    sessionId: string
    title: string
    updatedAt: number
    messages: Array<{ id: string; role: 'user' | 'assistant'; content: string; createdAt?: number; isStreaming?: boolean }>
    activeResultSummary: string | null
  }>
  createNewSession: typeof mockCreateNewSession
  switchSession: typeof mockSwitchSession
  renameSession: typeof mockRenameSession
  archiveSession: typeof mockArchiveSession
  restoreSession: typeof mockRestoreSession
  deleteSession: typeof mockDeleteSession
} = { ...defaultAgentState }

jest.mock('@/lib/agent/agent-context', () => ({
  useAgent: () => mockAgentState,
}))

describe('Agent Session Popover, Run Info Popover, and Vertical Trace Output', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    jest.clearAllMocks()
    mockAgentState = { ...defaultAgentState }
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

    // Row items do not display session IDs; header displays active sessionId copy button, and clicking a row switches sessions
    const rowsBeforeClick = Array.from(dialog?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    expect(rowsBeforeClick.map((r) => r.textContent)).toEqual(['当前超期 stash 有哪些', '排查未合入分支'])
    const rowTitleText = Array.from(dialog?.querySelectorAll('span') ?? []).find((el) => el.textContent === '排查未合入分支')
    expect(rowTitleText).toBeTruthy()
    act(() => {
      rowTitleText?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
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
    expect(mockShowUndo).toHaveBeenCalledWith(
      expect.objectContaining({
        message: '已归档会话「排查未合入分支」',
        undoLabel: '撤销',
        position: 'top',
        onUndo: expect.any(Function),
      })
    )
    const undoOpts = mockShowUndo.mock.calls[0]?.[0] as { onUndo?: () => void } | undefined
    undoOpts?.onUndo?.()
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

  it('sorts sessions strictly by updatedAt desc and renders a text-free spinner on running sessions', () => {
    mockAgentState = {
      ...defaultAgentState,
      sessionId: 'sess_older_active',
      isProcessing: true,
      messages: [{ id: 'u_old', role: 'user', content: '旧会话正在跑', createdAt: 100 }],
      sessions: [
        {
          sessionId: 'sess_older_active',
          title: '旧会话正在跑',
          updatedAt: 100,
          messages: [{ id: 'u_old', role: 'user', content: '旧会话正在跑', createdAt: 100 }],
          activeResultSummary: null,
        },
        {
          sessionId: 'sess_newest_bg',
          title: '最新会话后台流式输出',
          updatedAt: 500,
          messages: [
            { id: 'u_new', role: 'user', content: '最新会话后台流式输出', createdAt: 490 },
            { id: 'a_new', role: 'assistant', content: '正在检查...', createdAt: 500, isStreaming: true },
          ],
          activeResultSummary: null,
        },
        {
          sessionId: 'sess_mid_idle',
          title: '中间空闲会话',
          updatedAt: 300,
          messages: [{ id: 'u_mid', role: 'user', content: '中间空闲会话', createdAt: 300 }],
          activeResultSummary: null,
        },
      ],
    }

    act(() => {
      root.render(<AgentSessionPopover />)
    })

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="会话切换与 Session ID"]')
    act(() => {
      trigger?.click()
    })

    const rows = Array.from(host.querySelectorAll<HTMLElement>('[role="menuitem"]'))
    expect(rows.map((r) => r.textContent)).toEqual(['最新会话后台流式输出', '中间空闲会话', '旧会话正在跑'])

    // Running rows display a right-side text-free spinner + aria-busy without any extra running text label; hover swaps opacity without reflow
    expect(rows[0]?.getAttribute('aria-busy')).toBe('true')
    const rightSlot0 = rows[0]?.lastElementChild
    const spinnerEl0 = rightSlot0?.querySelector('[data-testid="session-spinner"]')
    expect(spinnerEl0).toBeTruthy()
    expect(spinnerEl0?.parentElement?.className).toContain('group-hover:opacity-0')
    expect(spinnerEl0?.parentElement?.className).toContain('pointer-events-none')
    const actionsWrapClass = rows[0]?.querySelector('button[aria-label^="重命名当前会话"]')?.closest('div')?.className || ''
    expect(actionsWrapClass).toContain('opacity-0')
    expect(actionsWrapClass).toContain('group-hover:opacity-100')
    expect(actionsWrapClass).not.toContain('hidden')
    expect(rows[1]?.getAttribute('aria-busy')).toBeNull()
    expect(rows[1]?.querySelector('[data-testid="session-spinner"]')).toBeNull()
    expect(rows[2]?.getAttribute('aria-busy')).toBe('true')
    expect(rows[2]?.lastElementChild?.querySelector('[data-testid="session-spinner"]')).toBeTruthy()
  })

  it('opens Run Info Popover on click with individual Copy icon and Log page Link per identifier', () => {
    const copySpy = jest.spyOn(clipboardMod, 'copyToClipboard').mockResolvedValue(true)

    act(() => {
      root.render(<AgentRunInfoPopover sessionId="sess_abc" runId="run_xyz" traceId="tr_999" />)
    })

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="查看与复制 Session / Run / Trace ID"]')
    expect(trigger).toBeTruthy()
    const tooltipHost = trigger?.closest('[data-tooltip-content]')
    expect(tooltipHost?.getAttribute('data-tooltip-content')).toBe('查看与复制 Session / Run / Trace ID')
    expect(tooltipHost?.getAttribute('data-tooltip-placement')).toBe('top')
    expect(tooltipHost?.getAttribute('data-tooltip-suppressed')).toBe('false')

    act(() => {
      trigger?.click()
    })
    expect(tooltipHost?.getAttribute('data-tooltip-suppressed')).toBe('true')

    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('会话 ID:sess_abc')
    expect(dialog?.textContent).toContain('运行 ID:run_xyz')
    expect(dialog?.textContent).toContain('Trace ID:tr_999')

    const copyRunBtn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="复制 ID: 运行 ID"]')
    act(() => {
      copyRunBtn?.click()
    })
    expect(copySpy).toHaveBeenCalledWith('run_xyz')

    const anchorEls = [...(dialog?.querySelectorAll<HTMLAnchorElement>('a') ?? [])]
    expect(anchorEls.map((a) => a.getAttribute('href'))).toEqual(['/dev/agent-logs?q=sess_abc', '/dev/agent-logs?q=run_xyz', '/dev/agent-logs?q=tr_999&id=tr_999'])
    for (const anchor of anchorEls) {
      expect(anchor.getAttribute('target')).toBe('_blank')
      expect(anchor.getAttribute('rel')).toBe('noopener noreferrer')
    }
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
