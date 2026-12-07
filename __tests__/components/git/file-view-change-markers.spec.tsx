/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { buildFileChangeMarkers, parseHunks } from '@/components/git/diff/DiffViewHelpers'
import { GitHighlightedCode } from '@/components/git/GitHighlightedCode'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
  useLocaleCode: () => 'en',
}))

jest.mock('@/components/theme/ThemeProvider', () => ({
  useThemeMode: () => 'light',
}))

jest.mock('@/components/git/gitHighlight', () => ({
  getCachedGitCodeTokens: () => null,
  highlightGitCode: () => new Promise(() => {}),
  highlightGitLines: () => new Promise(() => {}),
}))

describe('File view change markers', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('derives add, modify, pure deletion, and stepper block markers from hunks and renders them on code rows', async () => {
    const content = ['line1', 'line2_modified', 'line3', 'line4_added', 'line5_after_del'].join('\n')
    const patch = [
      '@@ -1,5 +1,5 @@',
      ' line1',
      '-line2_old',
      '+line2_modified',
      ' line3',
      '+line4_added',
      '-deleted_only',
      ' line5_after_del',
      '@@ -6,1 +5,0 @@',
      '-deleted_tail',
    ].join('\n')

    const hunks = parseHunks(patch)
    const markers = buildFileChangeMarkers(hunks)

    expect(markers.lineKinds.get(2)).toBe('modify')
    expect(markers.lineKinds.get(4)).toBe('add')
    expect(markers.deletedBefore.get(5)).toBe(1)
    expect(markers.deletedBefore.get(6)).toBe(1)
    expect(markers.blocks).toEqual([
      { lineIndex: 1, count: 1 },
      { lineIndex: 3, count: 1 },
      { lineIndex: 4, count: 1 },
      { lineIndex: 5, count: 1 },
    ])

    await act(async () => {
      root.render(<GitHighlightedCode content={content} path="sample.go" changeMarkers={markers} />)
    })

    const modifyRow = host.querySelector('[data-diff-line-idx="1"]')
    const addRow = host.querySelector('[data-diff-line-idx="3"]')
    const deletedAnchorRow = host.querySelector('[data-diff-line-idx="4"]')
    const tailDeletionRow = host.querySelector('[data-deleted-before="1"]:last-child')

    expect(modifyRow?.getAttribute('data-change-kind')).toBe('modify')
    expect(addRow?.getAttribute('data-change-kind')).toBe('add')
    expect(deletedAnchorRow?.getAttribute('data-deleted-before')).toBe('1')
    expect(tailDeletionRow?.textContent).toContain('-1')
  })
})
