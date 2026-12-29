/** @jest-environment jsdom */
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { MarkedLinesToolbarPill } from '@/components/git/diff/CodeSelectionMarkBar'
import { HunkBlock } from '@/components/git/diff/DiffHunkBlock'
import type { Hunk } from '@/components/git/diff/DiffViewHelpers'
import { MarkedLinesProvider } from '@/components/git/diff/MarkedLinesContext'
import { applyLineMarkRange, countMarkedLines, formatLineMarksBadge, isLineMarked, parseLineMarks, serializeLineMarks, toggleSingleLineMark } from '@/lib/git/line-marks'
import { makeShareUrl } from '@/lib/git/resolver'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockCopyToClipboard = jest.fn<Promise<void>, [string]>(async () => undefined)
const mockNotifySuccess = jest.fn()

jest.mock('@/lib/clipboard', () => ({
  copyToClipboard: (val: string) => mockCopyToClipboard(val),
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({
    success: (...args: unknown[]) => mockNotifySuccess(...args),
    error: jest.fn(),
    info: jest.fn(),
  }),
}))

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
  useLocaleCode: () => 'en',
}))

jest.mock('@/components/git/GitHighlightedCode', () => {
  const actual = jest.requireActual<typeof import('@/components/git/GitHighlightedCode')>('@/components/git/GitHighlightedCode')
  return {
    ...actual,
    useGitLineTokens: () => null,
  }
})

describe('Line marking & share link codec', () => {
  it('parses, merges, splits, and serializes L/R diff ranges and #L hash fallbacks cleanly', () => {
    const parsed = parseLineMarks('R30-32, R33-35, L14, R10-12, R11')
    expect(parsed).toEqual([
      { side: 'L', start: 14, end: 14 },
      { side: 'R', start: 10, end: 12 },
      { side: 'R', start: 30, end: 35 },
    ])
    expect(serializeLineMarks(parsed)).toBe('L14,R10-12,R30-35')
    expect(formatLineMarksBadge(parsed, false)).toBe('L14, R10–12, R30–35')
    expect(countMarkedLines(parsed)).toBe(1 + 3 + 6)
    expect(isLineMarked(parsed, 'L', 14)).toBe(true)
    expect(isLineMarked(parsed, 'R', 14)).toBe(false)
    expect(isLineMarked(parsed, 'R', 33)).toBe(true)

    // Unmarking a single line in the middle of R30-35 splits it cleanly into R30-31 and R33-35
    const afterSplit = toggleSingleLineMark(parsed, 'R', 32)
    expect(serializeLineMarks(afterSplit)).toBe('L14,R10-12,R30-31,R33-35')

    // Removing across multiple ranges
    const afterSweepRemove = applyLineMarkRange(afterSplit, 'R', 11, 33, 'remove')
    expect(serializeLineMarks(afterSweepRemove)).toBe('L14,R10,R34-35')

    // GitHub/GitLab #L10-L25 hash fallback maps to R10-25 when query param is absent
    expect(serializeLineMarks(parseLineMarks('', '#L10-L25'))).toBe('R10-25')
  })

  it('embeds markedLines into makeShareUrl query parameter without breaking corporate remote URLs', () => {
    const remote = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
    const url = makeShareUrl(remote, {
      remoteUrl: remote,
      hash: 'd1d3c8eb05cdde00d46b27cd2ddd23f93001edd0',
      file: 'domain/internal/core/service/manage/store_domain_manage_service.go',
      view: 'diff',
      markedLines: 'L15,R28-34',
      mode: 'edge',
    })
    expect(url).toBe(
      '/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/d1d3c8eb05cdde00d46b27cd2ddd23f93001edd0' +
        '?file=domain%2Finternal%2Fcore%2Fservice%2Fmanage%2Fstore_domain_manage_service.go&view=diff&lines=L15%2CR28-34' +
        `&remote=${encodeURIComponent(remote)}`
    )
  })
})

describe('Interactive gutter click, drag-sweep, Shift-range, and toolbar share pill', () => {
  let host: HTMLDivElement
  let root: Root

  const SAMPLE_HUNK: Hunk = {
    header: '@@ -10,5 +10,6 @@',
    lines: [
      { kind: 'context', oldNo: 10, newNo: 10, text: 'package manage' },
      { kind: 'del', oldNo: 11, text: 'oldCall()' },
      { kind: 'add', newNo: 11, text: 'newCallA()' },
      { kind: 'add', newNo: 12, text: 'newCallB()' },
      { kind: 'add', newNo: 13, text: 'newCallC()' },
      { kind: 'context', oldNo: 12, newNo: 14, text: 'return nil' },
    ],
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    mockCopyToClipboard.mockClear()
    mockNotifySuccess.mockClear()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('supports additive gutter clicks, drag-sweep range selection, copy share link, and Escape clear', async () => {
    let latestValue = ''

    function Demo() {
      const [marked, setMarked] = useState('')
      latestValue = marked
      return (
        <MarkedLinesProvider
          repo="edge_admin_1"
          remoteUrl="https://git.inshopline.com/shopline/center-1/website/backend/admin.git"
          hash="d1d3c8eb05cdde00d46b27cd2ddd23f93001edd0"
          filePath="domain/boot.go"
          shareView="diff"
          value={marked}
          onChange={setMarked}
        >
          <MarkedLinesToolbarPill />
          <HunkBlock hunk={SAMPLE_HUNK} path="domain/boot.go" />
        </MarkedLinesProvider>
      )
    }

    await act(async () => {
      root.render(<Demo />)
    })

    const rows = Array.from(host.querySelectorAll<HTMLElement>('[data-diff-line-idx]'))
    expect(rows.length).toBe(6)

    // 1. Click deleted line (row 1, oldNo=11 -> L11)
    const delGutter = rows[1].querySelectorAll('span')[0]
    await act(async () => {
      delGutter.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    expect(latestValue).toBe('L11')
    expect(rows[1].getAttribute('data-line-marked')).toBe('true')

    // 2. Drag-sweep across added lines R11 -> R13 (rows 2 -> 4) additively without clearing L11
    const addGutterStart = rows[2].querySelectorAll('span')[1]
    await act(async () => {
      addGutterStart.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    })
    await act(async () => {
      rows[3].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      rows[4].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    expect(latestValue).toBe('L11,R11-13')

    // 3. Toolbar pill displays 1/2 multi-range stepper and copies full share link
    const pill = host.querySelector('[data-testid="marked-lines-toolbar-pill"]')
    expect(pill).not.toBeNull()
    expect(pill?.textContent).toContain('1/2')

    const copyBtn = host.querySelector<HTMLButtonElement>('button[aria-label="git.diff.copyMarkedShareLink"]')
    expect(copyBtn).not.toBeNull()
    await act(async () => {
      copyBtn!.click()
    })
    expect(mockCopyToClipboard).toHaveBeenCalledTimes(1)
    expect(mockCopyToClipboard.mock.calls[0][0]).toContain('lines=L11%2CR11-13')

    // 4. Escape clears all marks
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(latestValue).toBe('')
    expect(host.querySelector('[data-testid="marked-lines-toolbar-pill"]')).toBeNull()
  })
})
