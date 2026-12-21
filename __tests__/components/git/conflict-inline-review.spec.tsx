/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { ConflictDiagnosticBanner } from '@/components/git/diff/ConflictDiagnosticBanner'
import { GitCodePane } from '@/components/git/GitCodePane'
import { buildThreeWayConflictRows } from '@/lib/git/conflict-diff-rows'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
import { describeConflictRegion } from '@/lib/git/conflict-severity-ui'
import type { ConflictSeverity } from '@/lib/git/conflict-types'

function makeRegion(overrides: Partial<ConflictRegion> = {}): ConflictRegion {
  return {
    parents: [0, 0],
    result: 0,
    patch: 0,
    parentEndLines: [0, 0],
    resultStartLine: 0,
    resultEndLine: 0,
    resolution: 'new_edit',
    severity: 'high',
    sideLineCounts: [1, 1, 1],
    extraLineCount: 1,
    diagnosticKind: 'new_edit',
    oursLines: ['a'],
    theirsLines: ['b'],
    resolvedLines: ['c'],
    ...overrides,
  }
}

describe('conflict inline CR annotations and multi-select severity popover', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  it('renders MR-style inline CR comment cards inside GitCodePane rows without duplicate top summary', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          <GitCodePane
            label="Merge Result"
            path="src/example.ts"
            rows={[
              {
                number: 1,
                kind: 'add',
                rowAccent: 'high',
                text: 'const merged = custom()',
                reviewAnnotation: {
                  id: 'region-0',
                  severity: 'high',
                  severityLabel: '高危',
                  title: '手动新增代码（1 行）',
                  message: '引入了双方原文均无的 1 行新代码',
                  lineRange: 'L1',
                  badge: '#1/1',
                  active: true,
                },
              },
            ]}
          />
        )
      })

      const card = host.querySelector('[data-git-cr-card="region-0"]')
      expect(card).not.toBeNull()
      expect(card?.querySelectorAll('svg')).toHaveLength(1)
      expect(card?.querySelector('[data-git-cr-severity-badge]')?.textContent).toBe('高危')
      expect(card?.textContent).toContain('手动新增代码（1 行）')
      expect(card?.textContent).toContain('引入了双方原文均无的 1 行新代码')
      expect(card?.textContent).toContain('L1')
      expect(card?.textContent).toContain('#1/1')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('uses an icon button + multi-select popover that stays open across toggles and supports reset', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const regions = [makeRegion({ severity: 'high' }), makeRegion({ severity: 'critical', resolution: 'unresolved', diagnosticKind: 'unresolved' })]
    const onSeverityFilterChange = jest.fn()
    const onJumpToExtraEdit = jest.fn()

    const renderBanner = async (selected: ConflictSeverity[]) => {
      await act(async () => {
        root.render(
          <ConflictDiagnosticBanner
            regions={regions}
            extraEditLines={[9]}
            severityFilter={selected}
            onSeverityFilterChange={onSeverityFilterChange}
            onJumpToExtraEdit={onJumpToExtraEdit}
          />
        )
      })
    }

    try {
      await renderBanner([])

      const trigger = host.querySelector<HTMLButtonElement>('[data-severity-popover-trigger]')!
      expect(trigger).not.toBeNull()
      expect(trigger.querySelectorAll('svg')).toHaveLength(1)
      expect(host.querySelector('[data-testid="severity-selected-count"]')).toBeNull()
      expect(host.textContent).not.toContain('askAgent')
      expect(host.textContent).not.toContain('问 Agent')

      // Open popover
      await act(async () => trigger.click())
      const criticalOption = document.body.querySelector<HTMLButtonElement>('[data-severity-option="critical"]')!
      expect(criticalOption).not.toBeNull()

      // Selecting keeps popover open and emits real-time selection
      await act(async () => criticalOption.click())
      expect(onSeverityFilterChange).toHaveBeenCalledWith(['critical'])
      expect(document.body.querySelector('[role="menu"]')).not.toBeNull()

      // Re-render with multiple selections -> trigger badge displays selected count (2)
      await renderBanner(['critical', 'high'])
      expect(host.querySelector('[data-testid="severity-selected-count"]')?.textContent).toBe('2')

      // Reset clears selection
      const resetBtn = document.body.querySelector<HTMLButtonElement>('[role="menu"] [data-severity-reset]')!
      await act(async () => resetBtn.click())
      expect(onSeverityFilterChange).toHaveBeenLastCalledWith([])

      // Extra-edit shortcut triggers jump
      const extraBtn = document.body.querySelector<HTMLButtonElement>('[data-severity-option="extra-edits"]')!
      await act(async () => extraBtn.click())
      expect(onJumpToExtraEdit).toHaveBeenCalledTimes(1)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('shows non-conflict parent/result diffs without rowAccent or review cards and skips empty conflict sides', () => {
    const p1 = ['import (', '  "config"', '  "friday"', '  "navigation"', ')'].join('\n')
    const p2 = ['import (', '  "aisection"', '  "config"', '  "navigation"', '  "cleanFromP2"', ')'].join('\n')
    const result = ['import (', '  "config"', '  "friday"', '  "navigation"', '  "cleanFromP2"', ')'].join('\n')
    const region = makeRegion({
      parents: [2, 3],
      parentEndLines: [2, 3],
      resultStartLine: 2,
      resultEndLine: 2,
      resolution: 'keep_ours',
      severity: 'medium',
      droppedSide: 'theirs',
      diagnosticKind: 'dropped_theirs',
      sideLineCounts: [1, 0, 1],
      oursLines: ['  "friday"'],
      theirsLines: [],
      resolvedLines: ['  "friday"'],
    })

    const buildRows = (content: string | null) => (content ?? '').split('\n').map((text, idx) => ({ text, number: idx + 1, kind: 'context' as const }))
    const [p1Rows, p2Rows, resultRows] = buildThreeWayConflictRows([p1, p2, result], [region], [], buildRows, {
      t: ((key: string) => key) as Parameters<typeof describeConflictRegion>[1],
    })

    // Empty P2 conflict side must not highlight the unrelated neighbor line ("navigation").
    expect(p2Rows[3].rowAccent).toBeUndefined()
    // Omitted non-conflict P2 line ("aisection") is shown as plain 'del' without severity accent or card.
    expect(p2Rows[1].kind).toBe('del')
    expect(p2Rows[1].rowAccent).toBeUndefined()
    expect(p2Rows[1].reviewAnnotation).toBeUndefined()
    // Cleanly merged P2 line ("cleanFromP2") is shown as plain 'add' in both P2 and Result without severity accent or card.
    expect(p2Rows[4].kind).toBe('add')
    expect(p2Rows[4].rowAccent).toBeUndefined()
    expect(resultRows[4].kind).toBe('add')
    expect(resultRows[4].rowAccent).toBeUndefined()
    expect(resultRows[4].reviewAnnotation).toBeUndefined()
    // Actual conflict block on P1 & Result keeps its severity accent and card.
    expect(p1Rows[2].rowAccent).toBe('medium')
    expect(resultRows[2].rowAccent).toBe('medium')
    expect(resultRows[2].reviewAnnotation?.severity).toBe('medium')
    expect(describeConflictRegion(region, ((key: string) => key) as Parameters<typeof describeConflictRegion>[1])).toBe('git.diff.diagDroppedTheirsNone')
  })
})
