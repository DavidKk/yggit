/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { ConflictDiagnosticBanner } from '@/components/git/diff/ConflictDiagnosticBanner'
import { GitCodePane } from '@/components/git/GitCodePane'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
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
})
