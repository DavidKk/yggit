/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { alignFile, LoadMoreSegmentBar, parseHunks, PlainRows, splitPairs, SplitRows } from '@/components/git/diff/DiffViewHelpers'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
  useLocaleCode: () => 'en',
}))

jest.mock('@/components/git/GitHighlightedCode', () => ({
  useGitLineTokens: () => null,
  GitDiffCodeText: ({ text }: { text: string }) => <span>{text}</span>,
}))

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

const FIVE_CHANGE_PATCH = [
  '@@ -10,11 +10,16 @@',
  ' func getCookieSigner(ctx context.Context, kmsKey, kmsValue string) {',
  ' \tlog := logger.Log(ctx)',
  '-\tkeyPairID, pem := parseCloudFrontCredential(kmsKey, kmsValue)',
  '+\tkeyPairID, pem := parseCloudFrontCredential(kmsValue)',
  ' \tif pem == "" {',
  ' \t\treturn nil, ErrKeyNotConfigured',
  ' \t}',
  '+\tusedKmsKeyFallback := keyPairID == ""',
  '+\tif usedKmsKeyFallback {',
  '+\t\tkeyPairID = kmsKey',
  '+\t}',
  ' \treturn nil, nil',
  ' }',
  '@@ -30,10 +34,9 @@',
  '-func parseCloudFrontCredential(kmsKey, raw string) {',
  '+func parseCloudFrontCredential(raw string) {',
  ' \tvalue := strings.TrimSpace(raw)',
  '-\tkeyPairID = kmsKey',
  ' \tpemStart := strings.Index(value, "BEGIN")',
  ' \tif pemStart < 0 {',
  '-\t\treturn keyPairID, value',
  '+\t\treturn "", value',
  ' \t}',
  ' }',
].join('\n')

function buildNewContentLines() {
  const lines = Array.from({ length: 45 }, (_, idx) => `// line ${idx + 1}`)
  lines[9] = 'func getCookieSigner(ctx context.Context, kmsKey, kmsValue string) {'
  lines[10] = '\tlog := logger.Log(ctx)'
  lines[11] = '\tkeyPairID, pem := parseCloudFrontCredential(kmsValue)'
  lines[12] = '\tif pem == "" {'
  lines[13] = '\t\treturn nil, ErrKeyNotConfigured'
  lines[14] = '\t}'
  lines[15] = '\tusedKmsKeyFallback := keyPairID == ""'
  lines[16] = '\tif usedKmsKeyFallback {'
  lines[17] = '\t\tkeyPairID = kmsKey'
  lines[18] = '\t}'
  lines[19] = '\treturn nil, nil'
  lines[20] = '}'
  lines[33] = 'func parseCloudFrontCredential(raw string) {'
  lines[34] = '\tvalue := strings.TrimSpace(raw)'
  lines[35] = '\tpemStart := strings.Index(value, "BEGIN")'
  lines[36] = '\tif pemStart < 0 {'
  lines[37] = '\t\treturn "", value'
  lines[38] = '\t}'
  lines[39] = '}'
  return lines.join('\n')
}

describe('Split diff change navigation', () => {
  it('maps and jumps to all 5 change blocks including paired edits (1st, 3rd, 5th) in SplitRows', async () => {
    const hunks = parseHunks(FIVE_CHANGE_PATCH)
    const aligned = alignFile(buildNewContentLines(), false, hunks)
    const pairs = splitPairs(aligned)

    // Collect contiguous change block start indices in `aligned` (mirrors GitFileDiff fullChangeBlocks)
    const changeStarts: number[] = []
    let inBlock = false
    for (let i = 0; i < aligned.length; i++) {
      const isChange = aligned[i].kind === 'add' || aligned[i].kind === 'del'
      if (isChange && !inBlock) {
        changeStarts.push(i)
        inBlock = true
      } else if (!isChange) {
        inBlock = false
      }
    }
    expect(changeStarts).toHaveLength(5)

    for (let step = 0; step < changeStarts.length; step++) {
      const activeIndex = changeStarts[step]
      const expectedPairIdx = pairs.findIndex((pair) => pair.leftIndex === activeIndex || pair.rightIndex === activeIndex)
      expect(expectedPairIdx).toBeGreaterThanOrEqual(0)

      await act(async () => {
        root.render(<SplitRows rows={aligned} path="theme/internal/editor/cloudfront/cookie.go" activeIndex={activeIndex} targetSequence={step + 1} />)
      })

      const targetRows = host.querySelectorAll(`[data-code-line="${expectedPairIdx}"]`)
      expect(targetRows.length).toBeGreaterThanOrEqual(1)
      expect(targetRows[0]?.className).toContain('ring-warn')
    }
  })

  it('preserves diff hunks past truncated content so split/full views still show changes', () => {
    const truncatedContent = ['line1', 'line2', 'line3'].join('\n')
    const patchPastCutoff = ['@@ -2060,4 +2060,4 @@', ' before_ctx', '-old_dep v1.0.0', '+new_dep v2.0.0', ' after_ctx'].join('\n')
    const hunks = parseHunks(patchPastCutoff)
    const aligned = alignFile(truncatedContent, false, hunks)
    const pairs = splitPairs(aligned)

    expect(aligned.filter((r) => r.kind === 'del')).toEqual([{ kind: 'del', text: 'old_dep v1.0.0', oldNo: 2061 }])
    expect(aligned.filter((r) => r.kind === 'add')).toEqual([{ kind: 'add', text: 'new_dep v2.0.0', newNo: 2061 }])
    expect(pairs.some((p) => p.left?.kind === 'del' && p.right?.kind === 'add')).toBe(true)
  })

  it('keeps both in-range and overflow hunks without duplicates and supports straddling hunks', () => {
    const content = ['l1', 'l2_new', 'l3', 'l4', 'l5'].join('\n')
    const patch = [
      '@@ -1,3 +1,3 @@',
      ' l1',
      '-l2_old',
      '+l2_new',
      ' l3',
      '@@ -4,3 +4,4 @@',
      ' l4',
      '-l5_old',
      '+l5',
      '+l6_after_cutoff',
      '@@ -2060,2 +2061,0 @@',
      '-deleted_tail_1',
      '-deleted_tail_2',
    ].join('\n')

    const hunks = parseHunks(patch)
    const aligned = alignFile(content, false, hunks)

    expect(aligned.filter((r) => r.kind === 'del').map((r) => r.text)).toEqual(['l2_old', 'l5_old', 'deleted_tail_1', 'deleted_tail_2'])
    expect(aligned.filter((r) => r.kind === 'add').map((r) => r.text)).toEqual(['l2_new', 'l5', 'l6_after_cutoff'])
  })

  it('handles emptied files without inserting a phantom blank context line and renders PlainRows', async () => {
    const hunks = parseHunks(['@@ -1,2 +0,0 @@', '-lineA', '-lineB'].join('\n'))
    const aligned = alignFile('', false, hunks)
    expect(aligned).toEqual([
      { kind: 'del', text: 'lineA', oldNo: 1 },
      { kind: 'del', text: 'lineB', oldNo: 2 },
    ])

    await act(async () => {
      root.render(<PlainRows rows={aligned} path="emptied.txt" />)
    })
    expect(host.textContent).toContain('lineA')
    expect(host.textContent).toContain('lineB')
  })

  it('renders LoadMoreSegmentBar with loaded line count and invokes incremental callback', async () => {
    const onLoadMore = jest.fn()
    await act(async () => {
      root.render(<LoadMoreSegmentBar content={'a\nb\nc\n'} loadingMore={false} onLoadMore={onLoadMore} />)
    })
    const btn = host.querySelector('button')!
    expect(btn).not.toBeNull()
    await act(async () => btn.click())
    expect(onLoadMore).toHaveBeenCalledTimes(1)
  })
})
