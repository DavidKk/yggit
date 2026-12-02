/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { CommitStatusBadge } from '@/components/git/CommitStatusBadge'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { CONFLICT_ANALYSIS_VERSION } from '@/lib/git/conflict-types'
import type { GitCommit } from '@/lib/git/types'

jest.mock('@/components/i18n/LocaleProvider', () => {
  const t = (key: string) => key
  return { useT: () => t, useLocaleCode: () => 'zh' }
})

const mergeCommit: GitCommit = {
  hash: '3333333333333333333333333333333333333333',
  short: '3333333',
  parents: ['1111111111111111111111111111111111111111', '2222222222222222222222222222222222222222'],
  refs: [],
  author: 'Author',
  date: '2026-01-03',
  subject: "Merge branch 'feature/test' into main",
}

const baseRecord: MergeConflictRecord = {
  hash: mergeCommit.hash,
  hasConflict: true,
  conflictCount: 2,
  conflictFiles: ['pkg/clean.go', 'pkg/high.go'],
  analysisVersion: CONFLICT_ANALYSIS_VERSION,
  status: 'conflicted',
  analyzedAt: Date.now(),
}

describe('CommitStatusBadge severity colors, icons, and highest-risk selection', () => {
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

  it('renders distinct red/yellow/green classes and icons for critical, high, medium, and low severities', async () => {
    const scenarios = [
      {
        expectedClass: 'text-fail',
        record: { ...baseRecord, unresolvedConflictFiles: ['pkg/app.go'] },
      },
      {
        expectedClass: 'text-red-600',
        record: {
          ...baseRecord,
          fileResolutions: {
            'pkg/clean.go': {
              critical: 0,
              high: 0,
              medium: 0,
              low: 1,
              unresolved: 0,
              newEdit: 0,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 1,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'low' as const,
            },
            'pkg/high.go': {
              critical: 0,
              high: 1,
              medium: 0,
              low: 0,
              unresolved: 0,
              newEdit: 1,
              keepOurs: 0,
              keepTheirs: 0,
              bothMerged: 0,
              extraEdits: 0,
              structural: 0,
              highestSeverity: 'high' as const,
            },
          },
          resolutionSummary: {
            critical: 0,
            high: 1,
            medium: 0,
            low: 1,
            unresolved: 0,
            newEdit: 1,
            keepOurs: 0,
            keepTheirs: 0,
            bothMerged: 1,
            extraEdits: 0,
            structural: 0,
            highestSeverity: 'high' as const,
          },
        },
      },
      {
        expectedClass: 'text-warn',
        record: {
          ...baseRecord,
          resolutionSummary: {
            critical: 0,
            high: 0,
            medium: 1,
            low: 1,
            unresolved: 0,
            newEdit: 0,
            keepOurs: 1,
            keepTheirs: 0,
            bothMerged: 1,
            extraEdits: 0,
            structural: 0,
            highestSeverity: 'medium' as const,
          },
        },
      },
      {
        expectedClass: 'text-ok',
        record: {
          ...baseRecord,
          resolutionSummary: {
            critical: 0,
            high: 0,
            medium: 0,
            low: 1,
            unresolved: 0,
            newEdit: 0,
            keepOurs: 0,
            keepTheirs: 0,
            bothMerged: 1,
            extraEdits: 0,
            structural: 0,
            highestSeverity: 'low' as const,
          },
        },
      },
    ]

    const svgSnapshots = new Set<string>()
    for (const item of scenarios) {
      await act(async () => {
        root.render(<CommitStatusBadge commit={mergeCommit} conflict={item.record} onOpenConflictView={jest.fn()} />)
      })
      const btn = container.querySelector('button')!
      expect(btn.className).toContain(item.expectedClass)
      svgSnapshots.add(btn.querySelector('svg')?.innerHTML || '')
    }
    expect(svgSnapshots.size).toBe(4)

    const onOpen = jest.fn()
    await act(async () => {
      root.render(<CommitStatusBadge commit={mergeCommit} conflict={scenarios[1].record} onOpenConflictView={onOpen} />)
    })
    await act(async () => {
      container.querySelector('button')!.click()
    })
    expect(onOpen).toHaveBeenCalledWith(mergeCommit.hash, 'pkg/high.go')
  })
})
