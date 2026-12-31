/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { WorkdeskBoard } from '@/components/workdesk/WorkdeskBoard'
import { WorkdeskCard } from '@/components/workdesk/WorkdeskCard'
import { WorkdeskTaskDetailView } from '@/components/workdesk/WorkdeskTaskDetailView'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockPush = jest.fn()
const mockReplace = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en', preference: 'en', ready: true, setLocale: jest.fn(), t: (k: string) => k }),
  useLocaleCode: () => 'en',
  useT: () => (key: string, params?: Record<string, unknown>) => {
    if (params) {
      return Object.entries(params).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), key)
    }
    return key
  },
}))

jest.mock('@/components/sk', () => ({
  Button: (props: React.ComponentProps<'button'>) => <button type="button" {...props} />,
  Badge: ({ children, dot: _d, tone: _t, size: _s, loading: _l, ...rest }: any) => <span {...rest}>{children}</span>,
  SwitchToggle: ({ checked, onCheckedChange, size: _sz, variant: _v, tooltip: _tp, ...rest }: any) => (
    <button type="button" role="switch" aria-checked={Boolean(checked)} onClick={() => onCheckedChange?.(!checked)} {...rest} />
  ),
  ScrollArea: ({ children, scrollClassName, scrollRef, scrollProps }: any) => (
    <div ref={scrollRef} data-testid="workdesk-detail-scroll-area" className={scrollClassName} {...scrollProps}>
      {children}
    </div>
  ),
  Select: ({ value, options, onChange, 'data-testid': testId, 'aria-label': ariaLabel }: any) => (
    <button type="button" data-testid={testId} aria-label={ariaLabel} onClick={() => onChange?.(options?.[1]?.value || value)}>
      {options?.find((o: any) => o.value === value)?.label || value}
    </button>
  ),
  Modal: ({ open, children, footer }: any) =>
    open ? (
      <div role="dialog">
        {children}
        {footer}
      </div>
    ) : null,
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

describe('Workdesk Components', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    mockPush.mockClear()
    mockReplace.mockClear()
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  const sampleCard: WorkCard = {
    id: 'sync-default-branches',
    groupKey: 'sync:default-branches',
    title: '同步默认分支',
    summary: '检查各项目默认分支与远端的同步状态',
    scope: '5 个项目',
    iconName: 'LuRefreshCw',
    categoryId: 'branch',
    categorySource: 'rule',
    state: 'prepared',
    itemIds: ['item1', 'item2'],
    createdAt: 1000,
    updatedAt: 1000,
  }

  const sampleItem: WorkItem = {
    id: 'item1',
    cardId: 'sync-default-branches',
    repoId: 'repo-1',
    repoAlias: 'Main App',
    name: 'main',
    summary: '远程领先，可安全快进',
    state: 'safe',
    findingIds: ['f1'],
    commit: 'a1b2c3d4e5f6',
    paths: ['src/index.ts'],
  }

  it('renders WorkdeskCard with title, scope, target link, and stacked deck layers for multiple projects', () => {
    act(() => {
      root.render(<WorkdeskCard card={sampleCard} />)
    })

    expect(host.textContent).toContain('同步默认分支')
    expect(host.textContent).toContain('workdesk.scope.projects')
    const link = host.querySelector('a')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('/workdesk/tasks/sync-default-branches')

    // Multiple projects: stacked card deck
    const wrapper = host.querySelector('[data-testid="workdesk-card-wrapper-sync-default-branches"]')
    expect(wrapper?.getAttribute('data-stacked')).toBe('true')
    expect(host.querySelector('[data-testid="card-stack-layer-bottom"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="card-stack-layer-middle"]')).not.toBeNull()

    // No right chevron arrow
    expect(host.querySelector('svg.lucide-chevron-right')).toBeNull()
  })

  it('formats large project counts and branch counts as 99+ on WorkdeskCard', () => {
    const hugeCard: WorkCard = {
      ...sampleCard,
      id: 'huge-task',
      scope: '140 个项目 · 120 Worktrees',
      projectCount: 140,
    }

    act(() => {
      root.render(<WorkdeskCard card={hugeCard} />)
    })

    expect(host.textContent).toContain('99+')
  })

  it('renders WorkdeskCard as a stacked deck for single project with multiple tasks, and flat when only 1 task exists across multiple projects', () => {
    const singleProjectMultiTaskCard: WorkCard = {
      ...sampleCard,
      id: 'merge-diverged-branches',
      scope: '1 个项目',
      projectCount: 1,
      itemIds: ['item1', 'item2', 'item3'],
    }

    act(() => {
      root.render(<WorkdeskCard card={singleProjectMultiTaskCard} />)
    })

    const stackedWrapper = host.querySelector('[data-testid="workdesk-card-wrapper-merge-diverged-branches"]')
    expect(stackedWrapper?.getAttribute('data-stacked')).toBe('true')
    expect(host.querySelector('[data-testid="card-stack-layer-bottom"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="card-stack-layer-middle"]')).not.toBeNull()

    const multiProjectSingleTaskCard: WorkCard = {
      ...sampleCard,
      id: 'multi-repo-single-task',
      scope: '5 个项目',
      projectCount: 5,
      itemIds: ['item1'],
    }

    act(() => {
      root.render(<WorkdeskCard card={multiProjectSingleTaskCard} />)
    })

    expect(host.textContent).toContain('workdesk.scope.projects')
    const flatWrapper = host.querySelector('[data-testid="workdesk-card-wrapper-multi-repo-single-task"]')
    expect(flatWrapper?.getAttribute('data-stacked')).toBe('false')
    expect(host.querySelector('[data-testid="card-stack-layer-bottom"]')).toBeNull()
    expect(host.querySelector('[data-testid="card-stack-layer-middle"]')).toBeNull()
  })

  it('renders WorkdeskBoard with 4 lanes and 99+ badge for large task counts', () => {
    const largeCard: WorkCard = {
      ...sampleCard,
      itemIds: Array.from({ length: 120 }, (_, i) => `item_${i}`),
    }
    act(() => {
      root.render(<WorkdeskBoard initialCards={[largeCard]} initialLastChecked={Date.now()} />)
    })

    // Check lane headings
    expect(host.textContent).toContain('workdesk.lane.branch')
    expect(host.textContent).toContain('workdesk.lane.merge')
    expect(host.textContent).toContain('workdesk.lane.standard')
    expect(host.textContent).toContain('workdesk.lane.review')

    // 4 equal-width horizontal columns on desktop
    expect(host.querySelector('.lg\\:grid-cols-4')).not.toBeNull()

    // 99+ badge for large tasks
    expect(host.textContent).toContain('99+')

    // Check presence of the card
    expect(host.textContent).toContain('同步默认分支')
  })

  it('renders WorkdeskTaskDetailView with left task list and right resolution diagnostics', () => {
    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={sampleCard} initialItems={[sampleItem]} initialItemId="item1" />)
    })

    // Topline close button for task set
    expect(host.querySelector('[data-testid="workdesk-detail-close-btn"]')).not.toBeNull()

    // Redundant top header strip removed
    expect(host.textContent).not.toContain('Git Workdesk')

    // Middle strip removed: no redundant "taskList" header strip
    expect(host.textContent).not.toContain('workdesk.detail.taskList')

    // Uses shared ScrollArea for the left task list
    expect(host.querySelector('[data-testid="workdesk-detail-scroll-area"]')).not.toBeNull()

    // Left List
    expect(host.textContent).toContain('Main App')
    expect(host.textContent).toContain('main')

    // Task items are draggable
    const itemEl = host.querySelector('[draggable="true"]')
    expect(itemEl).not.toBeNull()

    // Right Evidence Card: Non-repetitive problem title, direct project & branch links
    expect(host.textContent).toContain('workdesk.problemTitles.sync')
    expect(host.textContent).toContain('workdesk.findings.remoteAhead')
    expect(host.textContent).toContain('workdesk.detail.targetProject')
    expect(host.textContent).toContain('workdesk.detail.problemBranch')
    expect(host.textContent).toContain('workdesk.detail.problemDesc')
    expect(host.textContent).toContain('workdesk.detail.causeTitle')
    expect(host.textContent).toContain('workdesk.detail.riskTitle')
    expect(host.textContent).toContain('workdesk.detail.solutionTitle')

    // Direct Project and Branch navigation links (no redundant "openRepo" button)
    expect(host.querySelector('a[href*="/git/repo-1"]')).not.toBeNull()
    expect(host.querySelector('a[href*="/git/repo-1/branch/main"]')).not.toBeNull()
    expect(host.textContent).not.toContain('workdesk.detail.openRepo')

    // Verified removed prompt
    expect(host.textContent).not.toContain('workdesk.agent.prompt')

    // Git evidence links removed as requested
    expect(host.querySelector('a[href*="/git/repo-1/commit/a1b2c3d4e5f6"]')).toBeNull()
    expect(host.querySelector('a[href*="file=src%2Findex.ts"]')).toBeNull()
  })

  it('renders branch comparison, commit, file markers, and highlighted code snippets for code-related tasks', () => {
    const codeCard: WorkCard = {
      ...sampleCard,
      id: 'review-sensitive-secrets',
      title: '敏感信息与凭据防泄露检测',
      categoryId: 'review',
      itemIds: ['sec-1'],
    }
    const secItem: WorkItem = {
      id: 'sec-1',
      cardId: 'review-sensitive-secrets',
      repoId: 'repo-1',
      repoAlias: 'Main App',
      name: 'feat/checkout',
      summary: '在 src/secret.ts 检测到疑似 OpenAI Key',
      state: 'bad',
      findingIds: ['f-sec'],
      commit: '1234567890ab',
      paths: ['src/secret.ts'],
      meta: {
        ruleId: 'review-sensitive-secrets',
        targetBranch: 'origin/main',
        ahead: 2,
        behind: 1,
        codeSnippet: '+const apiKey = "[REDACTED_OPENAI_KEY]"',
      },
    }

    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="review-sensitive-secrets" initialCard={codeCard} initialItems={[secItem]} initialItemId="sec-1" />)
    })

    const markers = host.querySelector('[data-testid="workdesk-evidence-markers"]')
    expect(markers).not.toBeNull()
    expect(markers?.querySelector('a[href*="/git/repo-1/branch/origin%2Fmain"]')).not.toBeNull()
    expect(markers?.querySelector('a[href*="/git/repo-1/commit/1234567890ab"]')).not.toBeNull()
    expect(markers?.querySelector('a[href*="file=src%2Fsecret.ts"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="workdesk-evidence-code-blocks"]')?.textContent).toContain('[REDACTED_OPENAI_KEY]')
  })

  it('switches items in WorkdeskTaskDetailView updating browser URL via replaceState without router navigation', () => {
    const replaceStateSpy = jest.spyOn(window.history, 'replaceState')
    const item2: WorkItem = {
      ...sampleItem,
      id: 'item2',
      name: 'feature/login',
      summary: '需要合并到默认分支',
    }
    const cardWith2Items: WorkCard = {
      ...sampleCard,
      itemIds: ['item1', 'item2'],
    }

    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={cardWith2Items} initialItems={[sampleItem, item2]} initialItemId="item1" />)
    })

    const buttons = host.querySelectorAll('div[role="button"]')
    const targetItem = Array.from(buttons).find((btn) => btn.textContent?.includes('feature/login')) as HTMLElement | undefined
    expect(targetItem).toBeDefined()

    act(() => {
      targetItem?.click()
    })

    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', expect.stringContaining('/workdesk/tasks/sync-default-branches/items/item2'))
    expect(mockReplace).not.toHaveBeenCalled()
    expect(host.textContent).toContain('需要合并到默认分支')
    replaceStateSpy.mockRestore()
  })

  it('supports dragging cards on WorkdeskBoard', () => {
    act(() => {
      root.render(<WorkdeskBoard initialCards={[sampleCard]} initialLastChecked={Date.now()} />)
    })

    const draggableCard = host.querySelector('[draggable="true"]')
    expect(draggableCard).not.toBeNull()
  })

  it('supports onCollapse callback when top-left card is clicked in WorkdeskTaskDetailView', () => {
    const handleCollapse = jest.fn()
    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={sampleCard} initialItems={[sampleItem]} initialItemId="item1" onCollapse={handleCollapse} />)
    })

    const collapseBtn = host.querySelector('[data-testid="workdesk-detail-close-btn"]') as HTMLButtonElement | null
    expect(collapseBtn).not.toBeNull()
    act(() => {
      collapseBtn?.click()
    })
    expect(handleCollapse).toHaveBeenCalledTimes(1)
  })

  it('preserves stacked card deck layers during initial dealing in WorkdeskTaskDetailView when multiple items exist', () => {
    const multiItemCard: WorkCard = {
      ...sampleCard,
      itemIds: ['item1', 'item2', 'item3'],
    }
    const item2: WorkItem = { ...sampleItem, id: 'item2', name: 'feat/2' }
    const item3: WorkItem = { ...sampleItem, id: 'item3', name: 'feat/3' }

    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={multiItemCard} initialItems={[sampleItem, item2, item3]} initialItemId="item1" />)
    })

    // During dealing, card 0 has stacked deck underlayers
    expect(host.querySelector('[data-testid="card-stack-layer-bottom"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="card-stack-layer-middle"]')).not.toBeNull()
  })

  it('does not render stacked card deck layers in WorkdeskTaskDetailView when only 1 item exists', () => {
    const singleItemCard: WorkCard = {
      ...sampleCard,
      scope: '1 个项目',
      projectCount: 1,
      itemIds: ['item1'],
    }

    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={singleItemCard} initialItems={[sampleItem]} initialItemId="item1" />)
    })

    // Single item: no stacked layers
    expect(host.querySelector('[data-testid="card-stack-layer-bottom"]')).toBeNull()
    expect(host.querySelector('[data-testid="card-stack-layer-middle"]')).toBeNull()
  })

  it('renders expanded task detail inside WorkdeskBoard when initialActiveTaskId is provided', () => {
    act(() => {
      root.render(<WorkdeskBoard initialCards={[sampleCard]} initialActiveTaskId="sync-default-branches" />)
    })

    expect(host.textContent).toContain('同步默认分支')
    expect(host.querySelector('[data-testid="workdesk-detail-close-btn"]')).not.toBeNull()
  })

  it('triggers card selection and transition when card in WorkdeskBoard is clicked', () => {
    act(() => {
      root.render(<WorkdeskBoard initialCards={[sampleCard]} />)
    })

    const cardLink = host.querySelector('a[role="button"]') as HTMLElement | null
    expect(cardLink).not.toBeNull()

    act(() => {
      cardLink?.click()
    })

    expect(host.textContent).toContain('同步默认分支')
    // During lifting transition, proxy floating card renders stack underlayers
    const middleLayer = host.querySelector('[data-testid="card-stack-layer-middle"]') as HTMLElement | null
    expect(middleLayer).not.toBeNull()
  })

  it('dispatches yggit:agent_open with reference structure when Git Agent button is clicked', () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent')
    act(() => {
      root.render(<WorkdeskCard card={sampleCard} />)
    })

    const agentBtn = host.querySelector('[data-testid="workdesk-card-agent-btn"]') as HTMLButtonElement | null
    expect(agentBtn).not.toBeNull()

    act(() => {
      agentBtn?.click()
    })

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'yggit:agent_open',
        detail: expect.objectContaining({
          reference: expect.objectContaining({
            title: '同步默认分支',
          }),
        }),
      })
    )
    dispatchSpy.mockRestore()
  })

  it('dispatches yggit:agent_open when detail header Quote to Yggi button is clicked', () => {
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent')
    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={sampleCard} initialItems={[sampleItem]} initialItemId="item1" />)
    })

    const detailAgentBtn = host.querySelector('[data-testid="workdesk-detail-agent-btn"]') as HTMLButtonElement | null
    expect(detailAgentBtn).not.toBeNull()

    act(() => {
      detailAgentBtn?.click()
    })

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'yggit:agent_open',
        detail: expect.objectContaining({
          reference: expect.objectContaining({
            title: '同步默认分支',
            taskId: 'sync-default-branches',
          }),
        }),
      })
    )
    dispatchSpy.mockRestore()
  })

  it('shows trash dropzone on card drag and supports discarding and undoing cards', () => {
    act(() => {
      root.render(<WorkdeskBoard initialCards={[sampleCard]} />)
    })

    // Initially no trash dropzone; idle top toolbar row uses aligned min-h-8 height
    const topActionsRow = host.querySelector('[data-testid="workdesk-top-actions-row"]') as HTMLElement | null
    expect(topActionsRow?.className).toContain('min-h-8')
    expect(host.querySelector('[data-testid="workdesk-trash-dropzone"]')).toBeNull()

    // Start drag on card
    const draggableCard = host.querySelector('[draggable="true"]') as HTMLElement | null
    expect(draggableCard).not.toBeNull()

    const dataTransfer = {
      setData: jest.fn(),
      getData: jest.fn().mockReturnValue('sync-default-branches'),
      effectAllowed: '',
      dropEffect: '',
    }

    act(() => {
      const event = new Event('dragstart', { bubbles: true })
      Object.defineProperty(event, 'dataTransfer', {
        value: dataTransfer,
      })
      draggableCard?.dispatchEvent(event)
    })

    // Trash dropzone appears at the exact same h-9 row height with visible red dashed styling before hover
    const trashZone = host.querySelector('[data-testid="workdesk-trash-dropzone"]') as HTMLElement | null
    expect(trashZone).not.toBeNull()
    expect(trashZone?.className).toContain('h-8')
    expect(trashZone?.className).toContain('border-dashed')
    expect(trashZone?.className).toContain('border-red-')
    expect(trashZone?.className).toContain('text-red-')
    expect(trashZone?.textContent).toContain('workdesk.trashDrop')

    // Drop onto trash zone
    act(() => {
      const dropEvent = new Event('drop', { bubbles: true })
      Object.defineProperty(dropEvent, 'dataTransfer', {
        value: dataTransfer,
      })
      trashZone?.dispatchEvent(dropEvent)
    })

    // Undo toast appears
    expect(host.textContent).toContain('workdesk.ui.dismissedCardToast')
    expect(host.textContent).toContain('workdesk.action.undoDismiss')

    // Click undo
    const undoBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('workdesk.action.undoDismiss')) || null
    expect(undoBtn).not.toBeNull()
    act(() => {
      undoBtn?.click()
    })
  })

  it('navigates back to Workdesk when pressing Escape on detail view unless blocked by input or overlay', () => {
    const onCollapse = jest.fn()
    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="sync-default-branches" initialCard={sampleCard} initialItems={[sampleItem]} initialItemId="item1" onCollapse={onCollapse} />)
    })

    // Ignored when event originates inside an editable field
    const input = document.createElement('input')
    host.appendChild(input)
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCollapse).not.toHaveBeenCalled()
    input.remove()

    // Ignored when a dialog/popover overlay is open
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCollapse).not.toHaveBeenCalled()
    dialog.remove()

    // Collapses back to board on clean Escape
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onCollapse).toHaveBeenCalledTimes(1)

    // Standalone route falls back to router.push('/workdesk')
    act(() => {
      root.render(<WorkdeskTaskDetailView key="standalone-escape" taskId="sync-default-branches" initialCard={sampleCard} initialItems={[sampleItem]} initialItemId="item1" />)
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(mockPush).toHaveBeenCalledWith('/workdesk')
  })

  it('preserves /local prefix on Workdesk links and spans full width on horizontal code highlight scroll', () => {
    window.history.pushState(null, '', '/local/workdesk/tasks/agent_preset_trunk_sync_conflict_watch')
    try {
      act(() => {
        root.render(<WorkdeskCard card={sampleCard} />)
      })
      expect(host.querySelector('a')?.getAttribute('href')).toBe('/local/workdesk/tasks/sync-default-branches')

      const conflictCard: WorkCard = {
        ...sampleCard,
        id: 'agent_preset_trunk_sync_conflict_watch',
        groupKey: 'agent:agent_preset_trunk_sync_conflict_watch',
        categorySource: 'agent',
        originTag: 'preset',
        itemIds: ['conflict-item-1'],
      }
      const conflictItem: WorkItem = {
        id: 'conflict-item-1',
        cardId: 'agent_preset_trunk_sync_conflict_watch',
        repoId: 'git.inshopline.com/shopline/demo',
        repoAlias: 'demo',
        name: 'feat/demo',
        summary: 'Semantic conflict near trunk changes',
        state: 'warn',
        findingIds: ['f_conflict'],
        commit: 'deadbeef1234',
        paths: ['src/index.ts'],
        meta: {
          isAgentWatchItem: true,
          targetBranch: 'master',
          codeSnippet: '- const removedHelper = true\n+ const replacementHelper = false',
        },
      }

      act(() => {
        root.render(
          <WorkdeskTaskDetailView taskId="agent_preset_trunk_sync_conflict_watch" initialCard={conflictCard} initialItems={[conflictItem]} initialItemId="conflict-item-1" />
        )
      })

      const hrefs = Array.from(host.querySelectorAll('a')).map((a) => a.getAttribute('href') || '')
      expect(hrefs).toContain('/local/git/git.inshopline.com%2Fshopline%2Fdemo')
      expect(hrefs).toContain('/local/git/git.inshopline.com%2Fshopline%2Fdemo/branch/feat%2Fdemo')
      expect(hrefs).toContain('/local/git/git.inshopline.com%2Fshopline%2Fdemo/commit/deadbeef')
      expect(hrefs).toContain('/local/git/git.inshopline.com%2Fshopline%2Fdemo/commit/deadbeef1234?file=src%2Findex.ts&view=diff')
      for (const href of hrefs) {
        if (href.startsWith('/git/') || href.startsWith('/workdesk/')) {
          throw new Error(`Expected /local prefix in local mode, got "${href}"`)
        }
      }

      const codeBlocksContainer = host.querySelector('[data-testid="workdesk-evidence-code-blocks"]')
      expect(codeBlocksContainer?.querySelector('.min-w-full.w-max')).not.toBeNull()
    } finally {
      window.history.pushState(null, '', '/')
    }
  })

  it('auto-returns to Workdesk home when all items in a rule task are resolved', async () => {
    const { workdeskEngine } = await import('@/lib/workdesk/engine')
    const listeners = new Set<(res: { lastChecked: number; findings: never[]; cards: WorkCard[]; items: Record<string, WorkItem> }) => void>()
    const subSpy = jest.spyOn(workdeskEngine, 'subscribe').mockImplementation((fn) => {
      listeners.add(fn as never)
      return () => {
        listeners.delete(fn as never)
      }
    })
    window.history.pushState(null, '', '/local/workdesk/tasks/clean-stale-stashes')
    try {
      const stashCard: WorkCard = {
        ...sampleCard,
        id: 'clean-stale-stashes',
        title: '清理过期或已合并暂存',
        itemIds: ['stash_1'],
      }
      const stashItem: WorkItem = {
        ...sampleItem,
        id: 'stash_1',
        cardId: 'clean-stale-stashes',
        name: 'stash@{0}',
        summary: '可安全清理',
      }
      act(() => {
        root.render(<WorkdeskTaskDetailView taskId="clean-stale-stashes" initialCard={stashCard} initialItems={[stashItem]} initialItemId="stash_1" />)
      })
      expect(mockReplace).not.toHaveBeenCalled()

      act(() => {
        for (const fn of listeners) {
          fn({ lastChecked: Date.now(), findings: [], cards: [], items: {} })
        }
      })
      expect(mockReplace).toHaveBeenCalledWith('/local/workdesk')
    } finally {
      subSpy.mockRestore()
      window.history.pushState(null, '', '/')
    }
  })

  it('stays on custom Agent watch task page even when zero matches remain', () => {
    const emptyWatchTask = {
      id: 'watch_custom_1',
      title: 'Custom Watch',
      description: 'Custom watch rule',
      instruction: 'Check WIP',
      category: 'review' as const,
      source: 'agent' as const,
      enabled: true,
      matchCount: 0,
      matches: [],
      createdAt: 1000,
      updatedAt: 1000,
    }
    act(() => {
      root.render(<WorkdeskTaskDetailView taskId="watch_custom_1" initialWatchTask={emptyWatchTask} />)
    })
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it('supports Cmd+Click and Shift+Click multi-select, Escape clearing multi-select first, and dispatching selected items to Yggi or ignoring them', async () => {
    const item2: WorkItem = { ...sampleItem, id: 'item2', repoId: 'repo-b', repoAlias: 'Repo B', name: 'main', summary: 'Archived upstream' }
    const item3: WorkItem = { ...sampleItem, id: 'item3', repoId: 'repo-c', repoAlias: 'Repo C', name: 'master', summary: 'Not found upstream' }
    const multiCard: WorkCard = { ...sampleCard, id: 'remote-health-audit', title: 'Remote Health', itemIds: ['item1', 'item2', 'item3'] }
    const onCollapse = jest.fn()
    const dispatchSpy = jest.spyOn(window, 'dispatchEvent')

    const { workdeskEngine } = await import('@/lib/workdesk/engine')
    const markSpy = jest.spyOn(workdeskEngine, 'setProjectMark').mockResolvedValue()

    act(() => {
      root.render(
        <WorkdeskTaskDetailView taskId="remote-health-audit" initialCard={multiCard} initialItems={[sampleItem, item2, item3]} initialItemId="item1" onCollapse={onCollapse} />
      )
    })

    const card1 = host.querySelector('[data-item-id="item1"]') as HTMLElement | null
    const card3 = host.querySelector('[data-item-id="item3"]') as HTMLElement | null
    expect(card1).not.toBeNull()
    expect(card3).not.toBeNull()

    // Cmd+Click on card3 while item1 is focused toggles both item1 & item3
    act(() => {
      card3?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))
    })
    expect(host.querySelector('[data-testid="workdesk-selection-action-bar"]')).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-detail-agent-btn"]')).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-detail-settings-link"]')).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-detail-close-btn"]')).toBeNull()
    const toggleAllBtn = () => host.querySelector('[data-testid="workdesk-selection-toggle-all-btn"]') as HTMLButtonElement | null
    expect(toggleAllBtn()).not.toBeNull()
    expect(toggleAllBtn()?.getAttribute('data-all-selected')).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-detail-count-badge"]')?.textContent).toBe('2/3')
    expect(card3?.getAttribute('data-multi-selected')).toBe('true')
    expect(card1?.getAttribute('data-multi-selected')).toBe('true')
    expect(host.querySelector('[data-item-id="item2"]')?.getAttribute('data-multi-selected')).toBeNull()

    // Clicking header "Add selected to Yggi" sends both selected items in `detail.references`
    const addBtn = host.querySelector('[data-testid="workdesk-selection-agent-btn"]') as HTMLButtonElement | null
    act(() => {
      addBtn?.click()
    })
    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'yggit:agent_open',
        detail: expect.objectContaining({
          mode: 'append',
          references: expect.arrayContaining([
            expect.objectContaining({ itemId: 'item1', taskId: 'remote-health-audit' }),
            expect.objectContaining({ itemId: 'item3', taskId: 'remote-health-audit' }),
          ]),
        }),
      })
    )

    // Clicking toggle-all icon selects all 3 items and flips into active all-selected state
    act(() => {
      toggleAllBtn()?.click()
    })
    expect(host.querySelector('[data-item-id="item2"]')?.getAttribute('data-multi-selected')).toBe('true')
    expect(toggleAllBtn()?.getAttribute('data-all-selected')).toBe('true')

    // Clicking toggle-all icon again deselects all & restores normal header icons
    act(() => {
      toggleAllBtn()?.click()
    })
    expect(toggleAllBtn()).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-detail-close-btn"]')).not.toBeNull()

    // Re-select via Shift+Click, then first Escape clears multi-select without collapsing the view
    act(() => {
      card1?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      card3?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    })
    expect(card1?.getAttribute('data-multi-selected')).toBe('true')
    expect(host.querySelector('[data-item-id="item2"]')?.getAttribute('data-multi-selected')).toBe('true')
    expect(card3?.getAttribute('data-multi-selected')).toBe('true')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(toggleAllBtn()).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-detail-close-btn"]')).not.toBeNull()
    expect(onCollapse).not.toHaveBeenCalled()

    // Select again cleanly and ignore via header button
    act(() => {
      card1?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      card3?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    })
    const ignoreBtn = host.querySelector('[data-testid="workdesk-selection-ignore-btn"]') as HTMLButtonElement | null
    await act(async () => {
      ignoreBtn?.click()
    })
    expect(markSpy).toHaveBeenCalledTimes(3)
    expect(markSpy).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'remote-health-audit', repoId: 'repo-b', state: 'ignored', markedBy: 'user' }))
    expect(toggleAllBtn()).toBeNull()

    // Second Escape when not multi-selecting collapses back to board
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onCollapse).toHaveBeenCalledTimes(1)

    // Check secondary confirmation when ConfirmProvider is active: Cancel aborts, Confirm marks ignored
    const { ConfirmProvider } = await import('@/components/confirm/ConfirmProvider')
    act(() => {
      root.render(
        <ConfirmProvider>
          <WorkdeskTaskDetailView taskId="remote-health-audit" initialCard={multiCard} initialItems={[sampleItem, item2, item3]} initialItemId="item1" onCollapse={onCollapse} />
        </ConfirmProvider>
      )
    })
    const confirmCard1 = host.querySelector('[data-item-id="item1"]') as HTMLElement | null
    const confirmCard2 = host.querySelector('[data-item-id="item2"]') as HTMLElement | null
    act(() => {
      confirmCard1?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      confirmCard2?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))
    })
    markSpy.mockClear()
    const confirmIgnoreBtn = host.querySelector('[data-testid="workdesk-selection-ignore-btn"]') as HTMLButtonElement | null
    expect(confirmIgnoreBtn).not.toBeNull()
    act(() => {
      confirmIgnoreBtn?.click()
    })
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('workdesk.detail.ignoreSelectedConfirmTitle')
    const buttons = Array.from(dialog?.querySelectorAll('button') || [])
    const cancelBtn = buttons[buttons.length - 2] as HTMLButtonElement | undefined
    await act(async () => {
      cancelBtn?.click()
    })
    expect(markSpy).not.toHaveBeenCalled()

    act(() => {
      confirmIgnoreBtn?.click()
    })
    const confirmBtns = Array.from(document.body.querySelector('[role="dialog"]')?.querySelectorAll('button') || [])
    const proceedBtn = confirmBtns[confirmBtns.length - 1] as HTMLButtonElement | undefined
    await act(async () => {
      proceedBtn?.click()
    })
    expect(markSpy).toHaveBeenCalledTimes(2)

    markSpy.mockRestore()
    dispatchSpy.mockRestore()
  })

  it('builds canonical /git links instead of raw encoded filesystem paths when navigating from Workdesk items', async () => {
    const { buildWorkdeskGitHref } = await import('@/lib/workdesk/git-links')
    const localHref = (p: string) => `/local${p}`
    const project = {
      id: 'proj-sline',
      name: 'sline-theme-editor',
      group: 'Work',
      host: 'gitlab' as const,
      localPath: '/Users/davidjones/Develop/sl/sline-theme-editor',
      httpsUrl: 'https://git.inshopline.com/shopline/center-1/sline-theme-editor.git',
      local: true,
      remote: true,
      authorized: true,
    }

    expect(buildWorkdeskGitHref({ repoId: project.localPath, project, modeHref: localHref })).toBe(
      '/local/git/git.inshopline.com/shopline/center-1/sline-theme-editor?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fsline-theme-editor.git'
    )
    expect(buildWorkdeskGitHref({ repoId: project.localPath, project, branch: 'master', modeHref: localHref })).toBe(
      '/local/git/git.inshopline.com/shopline/center-1/sline-theme-editor/branch/master?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fsline-theme-editor.git'
    )
    expect(buildWorkdeskGitHref({ repoId: '/Users/davidjones/Develop/offline-repo', modeHref: localHref })).toMatch(/^\/local\/git\/l_[a-f0-9]+$/)
  })
})
