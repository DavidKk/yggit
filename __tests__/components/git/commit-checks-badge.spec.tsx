/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { CommitChecksBadge } from '@/components/git/graph/CommitChecksBadge'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { type CommitCheckItem, resolveCommitChecks, summarizeCommitChecks } from '@/lib/git/commit-checks'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { CONFLICT_ANALYSIS_VERSION } from '@/lib/git/conflict-types'
import type { GitCommit } from '@/lib/git/types'

const mergeCommit: GitCommit = {
  hash: 'abc1234567890abcdef1234567890abcdef12345',
  short: 'abc1234',
  parents: ['1111111111111111111111111111111111111111', '2222222222222222222222222222222222222222'],
  refs: [],
  author: 'Alice',
  date: '2026-12-13T10:00:00Z',
  subject: "Merge branch 'feat/test' into main",
}

const conflictRecord: MergeConflictRecord = {
  hash: mergeCommit.hash,
  hasConflict: true,
  conflictCount: 1,
  conflictFiles: ['src/app.ts'],
  unresolvedConflictFiles: ['src/app.ts'],
  analysisVersion: CONFLICT_ANALYSIS_VERSION,
  status: 'conflicted',
  analyzedAt: Date.now(),
}

describe('CommitChecksBadge unified multi-source aggregation & historical decay', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('aggregates multiple errors into an unambiguous × N pill and opens interactive popover sorted by severity', async () => {
    const onOpenConflict = jest.fn()
    const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null)
    const t = ((key: string) => key) as never

    const checks = resolveCommitChecks({
      commit: mergeCommit,
      isConflictedMerge: true,
      conflictRecord,
      ciSummary: {
        branch: 'main',
        provider: 'github',
        status: 'failed',
        sha: mergeCommit.hash,
        workflowName: 'CI Build',
        webUrl: 'https://github.com/org/repo/actions/runs/77',
        updatedAt: '2026-12-13T10:01:00Z',
      },
      extraChecks: [
        {
          id: 'deploy:vercel',
          category: 'deploy',
          label: 'Vercel Preview',
          status: 'pass',
          summary: 'Ready',
          url: 'https://vercel.com/org/proj/123',
        },
      ],
      onOpenConflictView: onOpenConflict,
      t,
    })

    const summary = summarizeCommitChecks(checks)!
    expect(summary.status).toBe('error')
    expect(summary.errorCount).toBe(2)
    expect(summary.passCount).toBe(1)

    try {
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <CommitChecksBadge checks={checks} isActiveTip />
          </LocaleProvider>
        )
      })

      const pill = container.querySelector('button[data-commit-checks-status="error"]') as HTMLButtonElement | null
      expect(pill).not.toBeNull()
      expect(pill!.textContent).toBe('2')
      expect(pill!.textContent).not.toContain('/')
      expect(pill!.getAttribute('data-commit-checks-decay')).toBe('active')
      expect(pill!.className).toContain('opacity-100')

      // Click pill to pin popover
      await act(async () => {
        pill!.click()
      })

      const itemButtons = Array.from(document.body.querySelectorAll('[data-check-item-status]'))
      expect(itemButtons).toHaveLength(3)
      expect(itemButtons.map((el) => el.getAttribute('data-check-item-status'))).toEqual(['error', 'error', 'pass'])

      // Click GitHub failed CI row -> opens external URL
      await act(async () => {
        ;(itemButtons[1] as HTMLButtonElement).click()
      })
      expect(openSpy).toHaveBeenCalledWith('https://github.com/org/repo/actions/runs/77', '_blank', 'noopener,noreferrer')
    } finally {
      openSpy.mockRestore()
    }
  })

  it('renders unified bordered icon + count pill with subtle opacity-75 decay for historical pass-only checks', async () => {
    const passChecks: CommitCheckItem[] = [
      {
        id: 'ci:github:hist',
        category: 'action',
        label: 'GitHub · Tests',
        status: 'pass',
        url: 'https://github.com/org/repo/actions/runs/10',
      },
      {
        id: 'deploy:vercel:hist',
        category: 'deploy',
        label: 'Vercel · Preview',
        status: 'pass',
        url: 'https://vercel.com/org/proj/10',
      },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en">
          <CommitChecksBadge checks={passChecks} isActiveTip={false} />
        </LocaleProvider>
      )
    })

    const pill = container.querySelector('button[data-commit-checks-status="pass"]') as HTMLButtonElement | null
    expect(pill).not.toBeNull()
    expect(pill!.textContent).toBe('2')
    expect(pill!.getAttribute('data-commit-checks-decay')).toBe('historical')
    expect(pill!.className).toContain('opacity-75')
    expect(pill!.className).toContain('group-hover/commit:opacity-100')
    expect(pill!.className).toContain('border-ok/45')
    expect(pill!.className).toContain('bg-ok/15')
  })

  it('renders ! N for warn-tier checks and triggers conflict callback cleanly from popover', async () => {
    const onConflict = jest.fn()
    const checks: CommitCheckItem[] = [
      {
        id: 'mr-conflict:1',
        category: 'mr',
        label: 'Merge Conflicts',
        status: 'warn',
        summary: '1 file resolved with medium risk',
        onAction: onConflict,
      },
    ]

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en">
          <CommitChecksBadge checks={checks} isActiveTip />
        </LocaleProvider>
      )
    })

    const pill = container.querySelector('button[data-commit-checks-status="warn"]') as HTMLButtonElement | null
    expect(pill).not.toBeNull()
    expect(pill!.textContent).toBe('1')

    await act(async () => {
      pill!.click()
    })

    const conflictBtn = document.body.querySelector('button[data-check-item-category="mr"]') as HTMLButtonElement | null
    expect(conflictBtn).not.toBeNull()
    await act(async () => {
      conflictBtn!.click()
    })
    expect(onConflict).toHaveBeenCalledTimes(1)
  })

  it('distinguishes high-risk resolved conflicts from hard failures using red warning triangle, High risk Badge, and unwrapped summary', async () => {
    const highRiskRecord: MergeConflictRecord = {
      hash: mergeCommit.hash,
      hasConflict: true,
      conflictCount: 1,
      conflictFiles: ['src/app.ts'],
      analysisVersion: CONFLICT_ANALYSIS_VERSION,
      status: 'conflicted',
      resolutionSummary: {
        critical: 0,
        high: 1,
        medium: 0,
        low: 0,
        unresolved: 0,
        newEdit: 0,
        keepOurs: 0,
        keepTheirs: 1,
        bothMerged: 0,
        extraEdits: 11,
        structural: 0,
        highestSeverity: 'high',
      },
      analyzedAt: Date.now(),
    }

    const t = ((key: string, params?: Record<string, unknown>) => (params && 'count' in params ? `${key}(${params.count})` : key)) as never

    const checks = resolveCommitChecks({
      commit: mergeCommit,
      isConflictedMerge: true,
      conflictRecord: highRiskRecord,
      t,
    })

    expect(checks[0].severityKind).toBe('risk')
    expect(checks[0].badgeLabel).toBe('git.commit.severityHigh')

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en">
          <CommitChecksBadge checks={checks} isActiveTip />
        </LocaleProvider>
      )
    })

    const pill = container.querySelector('button[data-commit-checks-status="error"]') as HTMLButtonElement | null
    expect(pill).not.toBeNull()
    expect(pill!.textContent).toBe('1')
    // Must render warning triangle icon (lucide triangle-alert has path starting with "m21.73") rather than X cross
    expect(pill!.querySelector('svg')?.innerHTML).toContain('m21.73')

    await act(async () => {
      pill!.click()
    })

    const badge = document.body.querySelector('[data-check-item-badge="fail"]')
    expect(badge?.textContent).toBe('git.commit.severityHigh')
    expect(document.body.textContent).toContain('git.mr.checksHighRiskConflicts(1)')
    expect(document.body.textContent).toContain('git.commit.kindExtraEdit(11)')
  })
})
