/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentSpotlightNavigator } from '@/components/git/agent/spotlight/AgentSpotlightNavigator'
import { applyToolExecutionSideEffects } from '@/lib/agent/agent-context-types'
import { SpotlightContext, type SpotlightContextValue, SpotlightProvider, useSpotlight } from '@/lib/agent/spotlight-context'
import type { SpotlightTarget } from '@/services/git/agent-impact'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({ useT: () => (key: string) => key }))
jest.mock('@/components/sk', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

const mockNextTarget = jest.fn()
const mockPrevTarget = jest.fn()
const mockClearSpotlight = jest.fn()

describe('AgentSpotlightNavigator', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    jest.useFakeTimers()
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
    jest.useRealTimers()
  })

  function renderNavigator(contextOverrides: Partial<SpotlightContextValue> = {}) {
    const mockTargets: SpotlightTarget[] = [
      { hash: '1111111', shortHash: '1111111', role: 'primary', evidenceGrade: 'Fact', reason: 'Commit 1', subject: 'feat: commit 1' },
      { hash: '2222222', shortHash: '2222222', role: 'primary', evidenceGrade: 'Fact', reason: 'Commit 2', subject: 'feat: commit 2' },
    ]
    const defaultContext: SpotlightContextValue = {
      active: true,
      targets: mockTargets,
      targetsMap: new Map(mockTargets.map((t) => [t.hash, t])),
      currentIndex: 0,
      currentTarget: mockTargets[0],
      focusedHash: '1111111',
      codeAnnotation: null,
      setSpotlightTargets: jest.fn(),
      clearSpotlight: mockClearSpotlight,
      nextTarget: mockNextTarget,
      prevTarget: mockPrevTarget,
      focusTarget: jest.fn(),
      setFocusedHash: jest.fn(),
      setCodeAnnotation: jest.fn(),
      clearCodeAnnotation: jest.fn(),
      registerNavigateHandler: jest.fn(() => () => {}),
      ...contextOverrides,
    }

    act(() => {
      root.render(
        <SpotlightContext.Provider value={defaultContext}>
          <AgentSpotlightNavigator />
        </SpotlightContext.Provider>
      )
    })
  }

  it('renders inside workspace bounds with consistent width class w-[580px] and disables chevrons for single item', () => {
    renderNavigator()
    const region = host.querySelector('[role="region"]')
    expect(region).not.toBeNull()
    expect(region?.className).toContain('w-[580px]')
    expect(region?.className).toContain('absolute')
    expect(region?.className).not.toContain('fixed')

    renderNavigator({
      targets: [{ hash: '1111111', shortHash: '1111111', role: 'primary', evidenceGrade: 'Fact', reason: 'Commit 1', subject: 'feat: commit 1' }],
      currentTarget: { hash: '1111111', shortHash: '1111111', role: 'primary', evidenceGrade: 'Fact', reason: 'Commit 1', subject: 'feat: commit 1' },
    })
    const buttons = host.querySelectorAll('button')
    expect(buttons[0].disabled).toBe(true)
    expect(buttons[1].disabled).toBe(true)
  })

  it('renders compact stepper with cursor: pointer', () => {
    renderNavigator()
    const buttons = host.querySelectorAll('button')
    const prevBtn = buttons[0]
    const nextBtn = buttons[1]

    expect(prevBtn).not.toBeNull()
    expect(nextBtn).not.toBeNull()
    expect(prevBtn.style.cursor).toBe('pointer')
    expect(nextBtn.style.cursor).toBe('pointer')
    expect(prevBtn.className).toContain('cursor-pointer')
    expect(nextBtn.className).toContain('cursor-pointer')
  })

  it('renders exit button with only icon and animates out on exit', () => {
    renderNavigator()
    // Exit button should not contain text "退出"
    expect(host.textContent).not.toContain('退出')
    const buttons = host.querySelectorAll('button')
    // Last button is the exit button
    const exitButton = buttons[buttons.length - 1]
    expect(exitButton).not.toBeNull()
    expect(exitButton.style.cursor).toBe('pointer')

    act(() => {
      exitButton?.click()
    })

    // Immediately after click, vanish animation style is applied
    const region = host.querySelector('[role="region"]') as HTMLElement
    expect(region?.style.animation).toContain('spotlight-pill-vanish')
    expect(mockClearSpotlight).not.toHaveBeenCalled()

    // After 400ms vanish duration, clearSpotlight is invoked
    act(() => {
      jest.advanceTimersByTime(400)
    })
    expect(mockClearSpotlight).toHaveBeenCalled()
  })

  it('triggers next and prev stepper controls', () => {
    renderNavigator()
    const buttons = host.querySelectorAll('button')
    const prevBtn = buttons[0]
    const nextBtn = buttons[1]

    act(() => {
      prevBtn.click()
    })
    expect(mockPrevTarget).toHaveBeenCalled()

    act(() => {
      nextBtn.click()
    })
    expect(mockNextTarget).toHaveBeenCalled()
  })

  it('renders clickable commit hash badge that triggers jump', () => {
    const mockFocusTarget = jest.fn()
    renderNavigator({ focusTarget: mockFocusTarget })

    const hashBadge = host.querySelector('button[aria-label="Jump to commit 1111111"]') as HTMLButtonElement
    expect(hashBadge).not.toBeNull()
    expect(hashBadge.textContent).toBe('1111111')
    expect(hashBadge.className).toContain('cursor-pointer')

    act(() => {
      hashBadge.click()
    })
    expect(mockFocusTarget).toHaveBeenCalledWith('1111111')
  })

  it('keeps deleted branch and stash records visible in sidebar spotlight while marking them deleted and non-clickable', () => {
    const locateHandler = jest.fn()
    let ctxRef: SpotlightContextValue | null = null
    function Capture() {
      ctxRef = useSpotlight()
      React.useEffect(() => ctxRef?.registerSidebarLocateHandler?.(locateHandler), [])
      return <AgentSpotlightNavigator />
    }

    act(() => {
      root.render(
        <SpotlightProvider>
          <Capture />
        </SpotlightProvider>
      )
    })

    act(() => {
      ctxRef?.setSidebarBranches?.(
        [
          { name: 'main', upstream: '', current: true, tip: '111' },
          { name: 'merge/a', upstream: '', current: false, tip: '222' },
          { name: 'merge/b', upstream: '', current: false, tip: '333' },
        ],
        []
      )
      ctxRef?.setSidebarSpotlightTargets?.([
        { section: 'local', id: 'merge/a', label: 'merge/a', role: 'primary', evidenceGrade: 'Fact', reason: 'merged' },
        { section: 'local', id: 'merge/b', label: 'merge/b', role: 'related', evidenceGrade: 'Fact', reason: 'merged' },
      ])
    })
    expect(host.querySelector('[role="region"]')).not.toBeNull()
    expect(host.textContent).toContain('1/2')

    // Deleting merge/a keeps both records (1/2), marks merge/a deleted, disables jump button, and blocks locate calls
    act(() => {
      ctxRef?.setSidebarBranches?.(
        [
          { name: 'main', upstream: '', current: true, tip: '111' },
          { name: 'merge/b', upstream: '', current: false, tip: '333' },
        ],
        []
      )
    })
    expect(host.querySelector('[role="region"]')).not.toBeNull()
    expect(host.textContent).toContain('1/2')
    expect(host.textContent).toContain('merge/a')
    expect(host.querySelector('[data-spotlight-deleted-badge]')).not.toBeNull()
    const deletedJumpBtn = host.querySelector<HTMLButtonElement>('button[aria-label^="merge/a"]')
    expect(deletedJumpBtn?.disabled).toBe(true)
    locateHandler.mockClear()
    act(() => {
      deletedJumpBtn?.click()
    })
    expect(locateHandler).not.toHaveBeenCalled()

    // Stepping to surviving item (merge/b) keeps normal clickable jump enabled
    act(() => {
      ctxRef?.nextSidebarTarget?.()
    })
    expect(host.textContent).toContain('2/2')
    expect(host.querySelector('[data-spotlight-deleted-badge]')).toBeNull()
    const liveJumpBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Locate merge/b"]')
    expect(liveJumpBtn?.disabled).toBe(false)
    act(() => {
      liveJumpBtn?.click()
    })
    expect(locateHandler).toHaveBeenCalledWith('local', 'merge/b')

    // Even when all highlighted branches are deleted, the stepper remains visible with deleted badges
    act(() => {
      ctxRef?.setSidebarBranches?.([{ name: 'main', upstream: '', current: true, tip: '111' }], [])
    })
    expect(host.querySelector('[role="region"]')).not.toBeNull()
    expect(host.textContent).toContain('2/2')
    expect(host.querySelector('[data-spotlight-deleted-badge]')).not.toBeNull()

    // Tool result returning nested sidebarSpotlightTargets: [] clears inspection immediately
    act(() => {
      applyToolExecutionSideEffects({
        toolExec: { ok: true, result: { deletedCount: 1, sidebarSpotlightTargets: [] } },
        mode: 'local',
        router: null,
        spotlightCtx: ctxRef,
      })
    })
    expect(host.querySelector('[role="region"]')).toBeNull()

    // Dropping stashes retains deleted stash record and marks it deleted + non-clickable
    act(() => {
      ctxRef?.setSidebarStashes?.([
        { name: 'stash@{0}', hash: 'aaa', base: '111', date: '2026-12-01', subject: 'wip 0' },
        { name: 'stash@{1}', hash: 'bbb', base: '111', date: '2026-12-01', subject: 'wip 1' },
      ])
      ctxRef?.setSidebarSpotlightTargets?.([{ section: 'stash', id: 'stash@{1}', hash: 'bbb', label: 'wip 1', role: 'primary', evidenceGrade: 'Fact', reason: 'stale' }])
    })
    expect(host.querySelector('[role="region"]')).not.toBeNull()
    act(() => {
      ctxRef?.setSidebarStashes?.([{ name: 'stash@{0}', hash: 'aaa', base: '111', date: '2026-12-01', subject: 'wip 0' }])
    })
    expect(host.querySelector('[role="region"]')).not.toBeNull()
    expect(host.textContent).toContain('1/1')
    expect(host.textContent).toContain('stash@{1}')
    expect(host.querySelector('[data-spotlight-deleted-badge]')).not.toBeNull()
    const stashDeletedBtn = host.querySelector<HTMLButtonElement>('button[aria-label^="stash@{1}"]')
    expect(stashDeletedBtn?.disabled).toBe(true)
  })
})
