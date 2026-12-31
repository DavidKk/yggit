/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { MobileAgentSidebarOverlay } from '@/components/mobile-app/agent/MobileAgentSidebarOverlay'
import { MobileDecisionBar } from '@/components/mobile-app/chrome/MobileDecisionBar'
import { MobileTopBar } from '@/components/mobile-app/chrome/MobileTopBar'
import { MobileProjectSwitcherSheet } from '@/components/mobile-app/home/MobileProjectSwitcherSheet'
import { MobilePulseHome } from '@/components/mobile-app/home/MobilePulseHome'
import { MobileBranchFlowList } from '@/components/mobile-app/pulse/MobileBranchFlowList'
import { MobileRiskSignalCard } from '@/components/mobile-app/pulse/MobileRiskSignalCard'
import * as agentQuote from '@/lib/agent/agent-quote'
import type { MobileFlaggedSignal, MobileRepoPulseSnapshot } from '@/lib/mobile-app/types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockSetDockMode = jest.fn()
let mockDockMode: 'collapsed' | 'dock-right' = 'collapsed'

jest.mock('@/lib/agent/agent-context', () => ({
  useAgent: () => ({
    dockMode: mockDockMode,
    setDockMode: mockSetDockMode,
    isProcessing: false,
    messages: [{ id: 'm1', role: 'assistant', content: 'Branch feat/JZY-3420 carries 2 stg-only commits.' }],
    globalActiveRuns: [],
  }),
}))

jest.mock('@/components/team/useTeamClientBinding', () => ({
  useTeamClientBinding: () => ({
    status: { connected: false },
  }),
}))

jest.mock('@/components/theme/ThemeSwitcher', () => ({
  ThemeSwitcher: () => <div data-testid="mock-theme-switcher" />,
}))

jest.mock('@/components/git/agent/AgentWorkspace', () => ({
  AgentWorkspace: ({ className }: { className?: string }) => <aside data-testid="mock-agent-workspace" className={className} />,
}))

jest.mock('@/components/i18n/LocaleSwitcher', () => ({
  LocaleSwitcher: () => <div data-testid="mock-locale-switcher" />,
}))

jest.mock('@/components/mobile-app/home/useMobileRemoteCatalog', () => ({
  formatMobileRelativeTime: () => '12m',
  useMobileRemoteCatalog: () => ({
    recentRepos: [
      {
        id: 'recent-1',
        name: 'admin',
        fullPath: 'shopline/center-1/website/backend/admin',
        repoKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
        origin: 'https://git.inshopline.com',
        host: 'git.inshopline.com',
        provider: 'gitlab',
        defaultBranch: 'master',
        updatedAt: '2026-12-30T03:00:00.000Z',
        flaggedCount: 2,
      },
    ],
    remoteRepos: [
      {
        id: 'remote-1',
        name: 'website-front',
        fullPath: 'shopline/center-1/website/frontend/website-front',
        repoKey: 'git.inshopline.com/shopline/center-1/website/frontend/website-front',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/frontend/website-front.git',
        origin: 'https://git.inshopline.com',
        host: 'git.inshopline.com',
        provider: 'gitlab',
        defaultBranch: 'main',
        updatedAt: '2026-12-30T02:00:00.000Z',
      },
    ],
    loading: false,
    authorizingId: null,
    unauthedProvidersWithClient: [],
    connectOAuth: jest.fn(),
    refresh: jest.fn(),
  }),
}))

const sampleSignal: MobileFlaggedSignal = {
  id: 'sig-env-1',
  signature: 'env_pollution:feat/JZY-3420:stg',
  kind: 'env_pollution',
  severity: 'error',
  source: 'program',
  title: "Environment branch 'stg' merged into feat/JZY-3420",
  reason: 'Detected stg merge commit c222222 inside feature branch lineage.',
  sourceBranch: 'stg',
  targetBranch: 'feat/JZY-3420',
  commitHash: 'c222222222222222222222222222222222222222',
  shortHash: 'c222222',
  author: 'bob',
  date: '2026-12-30T02:00:00.000Z',
  primaryFile: 'domain/boot.go',
  involvedFiles: ['domain/boot.go'],
  markedLines: 'R20-25',
}

const samplePulse: MobileRepoPulseSnapshot = {
  repoUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
  repoKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
  repoName: 'admin',
  primaryBranch: 'master',
  signals: [sampleSignal],
  activeSignalsCount: 1,
  branchFlows: [
    {
      name: 'feat/JZY-3420',
      baseBranch: 'master',
      targetBranch: 'master',
      isPrimary: false,
      health: 'polluted',
      tipHash: 'c222222222222222222222222222222222222222',
      shortHash: 'c222222',
      lastSubject: "Merge branch 'stg' into feat/JZY-3420",
      lastAuthor: 'bob',
      lastDate: '2026-12-30T02:00:00.000Z',
      ageDays: 1,
      uniqueCommitsSampled: 3,
      behindEstimate: 1,
      pollutedFrom: 'stg',
    },
  ],
  moduleHotspots: [{ moduleName: 'domain', touchCount: 4, percentage: 100, sampleFiles: ['domain/boot.go'] }],
  featureBatches: [
    {
      id: 'batch-1',
      title: 'feat(domain): register udb grpc client',
      targetBranch: 'master',
      headHash: 'c111111111111111111111111111111111111111',
      shortHash: 'c111111',
      author: 'alice',
      date: '2026-12-30T03:00:00.000Z',
      commitCount: 2,
      touchedFiles: ['domain/boot.go'],
      isMerge: true,
    },
  ],
  recentWindowCommits: 4,
  recentWindowMerges: 1,
  topModuleName: 'domain',
  topModulePct: 100,
}

describe('Mobile Agent-First UI components', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    mockDockMode = 'collapsed'
    mockSetDockMode.mockClear()
    jest.restoreAllMocks()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  function clickTestId(testId: string) {
    const el = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
    if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
    act(() => {
      el.click()
    })
  }

  it('toggles the right AgentWorkspace sidebar from MobileTopBar', () => {
    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <MobileTopBar title="admin" subtitle="master" />
        </LocaleProvider>
      )
    })

    clickTestId('mobile-header-yggi-toggle')
    expect(mockSetDockMode).toHaveBeenCalledWith('dock-right')
  })

  it('dispatches structured quoteToAgent payloads from MobileRiskSignalCard and MobileDecisionBar', () => {
    const quoteSpy = jest.spyOn(agentQuote, 'quoteToAgent').mockImplementation(() => {})
    const onVerify = jest.fn()
    const onQuoteDecision = jest.fn()

    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <MobileRiskSignalCard repoId={samplePulse.repoUrl} signal={sampleSignal} onVerify={onVerify} />
          <MobileDecisionBar
            hasSignal={true}
            isVerified={false}
            markedCount={0}
            onShareAlert={() => {}}
            onToggleVerified={() => {}}
            onClearMarkedLines={() => {}}
            onCopyMarkedLink={() => {}}
            onQuoteToYggi={onQuoteDecision}
          />
        </LocaleProvider>
      )
    })

    clickTestId('mobile-quote-risk-btn-env_pollution')
    expect(quoteSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'task',
        branch: 'stg',
        repoId: samplePulse.repoUrl,
      })
    )
    expect(onVerify).not.toHaveBeenCalled()

    clickTestId('mobile-verifier-yggi-btn')
    expect(onQuoteDecision).toHaveBeenCalledTimes(1)
  })

  it('renders MobileBranchFlowList as a flat technical list with wrapping names and inline Yggi quote trigger', () => {
    const quoteSpy = jest.spyOn(agentQuote, 'quoteToAgent').mockImplementation(() => {})
    const onSelectBranch = jest.fn()
    const longBranch = 'feat/JZY-3488/template-assign-hidden-resources'

    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <MobileBranchFlowList
            repoId={samplePulse.repoUrl}
            flows={[
              {
                ...samplePulse.branchFlows[0]!,
                name: longBranch,
                lastSubject: longBranch,
                health: 'healthy',
                pollutedFrom: undefined,
              },
            ]}
            onSelectBranch={onSelectBranch}
          />
        </LocaleProvider>
      )
    })

    const row = container.querySelector<HTMLElement>(`[data-testid="mobile-branch-flow-${longBranch}"]`)
    expect(row?.textContent).toContain(longBranch)
    // Subject identical to branch name must not repeat the branch name
    expect(row?.querySelector('p')).toBeNull()

    // Inline Yggi button stops propagation and quotes branch
    clickTestId(`mobile-quote-branch-${longBranch}`)
    expect(quoteSpy).toHaveBeenCalledWith(expect.objectContaining({ kind: 'branch', branch: longBranch }))
    expect(onSelectBranch).not.toHaveBeenCalled()
  })

  it('keeps MobilePulseHome search-free and moves repository search into MobileProjectSwitcherSheet', () => {
    const onOpenSwitcher = jest.fn()
    const onSelectRepo = jest.fn()

    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <MobileTopBar title="Repository Pulse" onOpenSwitcher={onOpenSwitcher} />
          <MobilePulseHome onSelectRepo={onSelectRepo} onOpenSwitcher={onOpenSwitcher} />
        </LocaleProvider>
      )
    })

    // Home must NOT render an inline search input or the redundant top Yggi hero card
    expect(container.querySelector('input[type="search"]')).toBeNull()
    expect(container.querySelector('[data-testid="mobile-agent-hero-card"]')).toBeNull()
    expect(container.querySelector('[data-testid="mobile-home-workdesk-link"]')?.getAttribute('href')).toBe('/workdesk')

    clickTestId('mobile-header-project-switcher')
    expect(onOpenSwitcher).toHaveBeenCalledTimes(1)

    clickTestId('mobile-home-open-switcher-btn')
    expect(onOpenSwitcher).toHaveBeenCalledTimes(2)

    // Switcher drawer slides in full-screen from the left with dedicated search input, right-edge drag handle, and Workdesk shortcut
    const onClose = jest.fn()
    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <MobileProjectSwitcherSheet open={true} onClose={onClose} onSelectRepo={onSelectRepo} />
        </LocaleProvider>
      )
    })

    const drawer = document.body.querySelector<HTMLElement>('[data-testid="mobile-project-switcher-drawer"]')
    const dragHandle = document.body.querySelector<HTMLElement>('[data-testid="mobile-switcher-drag-handle"]')
    expect(drawer?.className).toContain('fixed inset-0')
    expect(drawer?.className).toContain('w-full')
    expect(dragHandle).not.toBeNull()
    expect(document.body.querySelector('[data-testid="mobile-switcher-search-input"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="mobile-switcher-workdesk-link"]')?.getAttribute('href')).toBe('/workdesk')

    const itemBtn = document.body.querySelector<HTMLElement>('[data-testid="mobile-switcher-item-website-front"]')
    if (!itemBtn) throw new Error('Missing [data-testid="mobile-switcher-item-website-front"]')
    act(() => {
      itemBtn.click()
    })
    expect(onSelectRepo).toHaveBeenCalledWith(expect.objectContaining({ name: 'website-front' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    act(() => {
      dragHandle!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('renders MobileAgentSidebarOverlay full-screen with a left-edge drag handle that dismisses on Escape or ArrowRight', () => {
    mockDockMode = 'dock-right'
    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <MobileAgentSidebarOverlay />
        </LocaleProvider>
      )
    })

    const drawer = container.querySelector<HTMLElement>('[data-testid="mobile-agent-fullscreen-drawer"]')
    const handle = container.querySelector<HTMLElement>('[data-testid="mobile-agent-drag-handle"]')
    expect(drawer?.className).toContain('fixed inset-0')
    expect(drawer?.className).toContain('w-full')
    expect(handle).not.toBeNull()

    act(() => {
      handle!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(mockSetDockMode).toHaveBeenCalledWith('collapsed')
  })
})
