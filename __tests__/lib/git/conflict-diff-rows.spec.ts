import type { CodePaneRow } from '@/components/git/GitCodePane'
import { buildEnhancedRemergeRows, buildThreeWayConflictRows, pickDefaultConflictRegionIndex } from '@/lib/git/conflict-diff-rows'
import type { ConflictRegion } from '@/lib/git/conflict-regions'

function makeRegion(overrides: Partial<ConflictRegion> = {}): ConflictRegion {
  return {
    parents: [0, 0],
    result: 0,
    patch: 0,
    parentEndLines: [0, 0],
    resultStartLine: 0,
    resultEndLine: 0,
    resolution: 'keep_ours',
    severity: 'medium',
    droppedSide: 'theirs',
    sideLineCounts: [1, 1, 1],
    extraLineCount: 0,
    diagnosticKind: 'dropped_theirs',
    oursLines: ['const mode = "ours"'],
    theirsLines: ['const mode = "theirs"'],
    resolvedLines: ['const mode = "ours"'],
    ...overrides,
  }
}

function simpleBuildRows(content: string | null): CodePaneRow[] {
  if (!content) return []
  return content.split('\n').map((text, idx) => ({
    kind: 'context' as const,
    number: idx + 1,
    text,
  }))
}

describe('conflict-diff-rows', () => {
  it('picks highest severity region as default focus index', () => {
    expect(pickDefaultConflictRegionIndex([])).toBe(-1)
    const regions = [
      makeRegion({ severity: 'low', resolution: 'both_merged' }),
      makeRegion({ severity: 'medium', resolution: 'keep_ours' }),
      makeRegion({ severity: 'critical', resolution: 'unresolved' }),
      makeRegion({ severity: 'high', resolution: 'new_edit' }),
    ]
    expect(pickDefaultConflictRegionIndex(regions)).toBe(2)

    const highFirst = [makeRegion({ severity: 'medium', resolution: 'keep_theirs' }), makeRegion({ severity: 'high', resolution: 'new_edit' })]
    expect(pickDefaultConflictRegionIndex(highFirst)).toBe(1)
  })

  it('builds 3-way semantic highlights, word diffs, and out-of-conflict markers', () => {
    const regions = [
      makeRegion({
        parents: [0, 0],
        parentEndLines: [0, 0],
        result: 0,
        resultStartLine: 0,
        resultEndLine: 0,
        resolution: 'new_edit',
        severity: 'high',
        droppedSide: undefined,
        oursLines: ['const timeout = 1000'],
        theirsLines: ['const timeout = 2000'],
        resolvedLines: ['const timeout = 5000'],
        diagnosticKind: 'new_edit',
      }),
      makeRegion({
        parents: [2, 2],
        parentEndLines: [2, 2],
        result: 2,
        resultStartLine: 2,
        resultEndLine: 2,
        resolution: 'keep_ours',
        severity: 'medium',
        droppedSide: 'theirs',
        oursLines: ['return true'],
        theirsLines: ['return false'],
        resolvedLines: ['return true'],
      }),
    ]

    const p1 = ['const timeout = 1000', '// gap', 'return true'].join('\n')
    const p2 = ['const timeout = 2000', '// gap', 'return false'].join('\n')
    const res = ['const timeout = 5000', '// gap', 'return true', 'const extraEvilLine = 1'].join('\n')

    const t = (key: string) => key
    const [p1Rows, p2Rows, resRows] = buildThreeWayConflictRows([p1, p2, res], regions, [3], simpleBuildRows, { t: t as never, activeRegionIndex: 0 })

    expect(resRows[0].rowAccent).toBe('high')
    expect(resRows[0].kind).toBe('add')
    expect(resRows[0].diffRanges?.length).toBeGreaterThan(0)
    expect(resRows[0].reviewAnnotation).toMatchObject({
      severity: 'high',
      lineRange: 'L1',
      badge: '#1/2',
      active: true,
    })

    expect(p1Rows[2].kind).toBe('add')
    expect(p2Rows[2].kind).toBe('del')
    expect(p2Rows[2].rowAccent).toBe('medium')
    expect(resRows[2].reviewAnnotation).toMatchObject({
      severity: 'medium',
      lineRange: 'L3',
      badge: '#2/2',
      active: false,
    })

    // Evil-merge edit outside conflict hunks gets its own inline review note
    expect(resRows[3].rowAccent).toBe('high')
    expect(resRows[3].kind).toBe('add')
    expect(resRows[3].reviewAnnotation).toMatchObject({
      severity: 'high',
      lineRange: 'L4',
      badge: 'Evil Merge',
    })
  })

  it('builds enhanced remerge rows with meta headers, inline review annotations, and region line mapping', () => {
    const patch = [
      '@@ -1,4 +1,4 @@',
      '-<<<<<<< ours',
      '-const timeout = 1000',
      '-=======',
      '-const timeout = 2000',
      '->>>>>>> theirs',
      '+const timeout = 5000',
      ' const untouched = true',
    ].join('\n')

    const regions = [
      makeRegion({
        patch: 1,
        resultStartLine: 0,
        resultEndLine: 0,
        resolution: 'new_edit',
        severity: 'high',
        droppedSide: undefined,
        oursLines: ['const timeout = 1000'],
        theirsLines: ['const timeout = 2000'],
        resolvedLines: ['const timeout = 5000'],
        sideLineCounts: [1, 1, 1],
      }),
    ]

    const t = (key: string) => key
    const { rows, regionLineMap } = buildEnhancedRemergeRows(patch, regions, t as never)

    expect(regionLineMap).toEqual([1])
    expect(rows[1].kind).toBe('meta')
    expect(rows[1].rowAccent).toBe('high')
    expect(rows[1].text).toContain('P1(1) vs P2(1) -> (1)')

    const resolvedRow = rows.find((r) => r.kind === 'add')
    expect(resolvedRow?.text).toBe('const timeout = 5000')
    expect(resolvedRow?.diffRanges?.length).toBeGreaterThan(0)
    expect(resolvedRow?.reviewAnnotation).toMatchObject({
      severity: 'high',
      lineRange: 'L1',
      badge: '#1/1',
    })
  })

  it('builds non-repetitive localized review card titles across all conflict resolutions', () => {
    const zh = {
      'git.commit.severityCritical': '未解决',
      'git.commit.severityHigh': '高危',
      'git.commit.severityMedium': '仅留一侧',
      'git.commit.severityLow': '双方融合',
      'git.diff.regionUnresolved': '未解决（{count} 行）',
      'git.diff.regionNewEdit': '手动新增代码（{count} 行）',
      'git.diff.regionKeepOurs': '仅保留原分支（{count} 行）',
      'git.diff.regionKeepTheirs': '仅保留目标分支（{count} 行）',
      'git.diff.regionBothMerged': '双方融合（{count} 行）',
      'git.diff.diagUnresolved': 'diag-u',
      'git.diff.diagNewEdit': 'diag-n',
      'git.diff.diagDroppedTheirs': 'diag-kt',
      'git.diff.diagDroppedOurs': 'diag-ko',
      'git.diff.diagBothMerged': 'diag-bm',
    } as Record<string, string>
    const t = (key: string, params?: Record<string, unknown>) => (zh[key] ?? key).replace('{count}', String(params?.count ?? ''))

    const p1 = ['a', 'b', 'c', 'd'].join('\n')
    const p2 = ['a2', 'b2', 'c2', 'd2'].join('\n')
    const res = ['<<<<<<< ours', 'newLine', 'b', 'd1d2'].join('\n')
    const regions = [
      makeRegion({ parents: [0, 0], parentEndLines: [0, 0], resultStartLine: 0, resultEndLine: 0, severity: 'critical', resolution: 'unresolved', diagnosticKind: 'unresolved' }),
      makeRegion({
        parents: [1, 1],
        parentEndLines: [1, 1],
        resultStartLine: 1,
        resultEndLine: 1,
        severity: 'high',
        resolution: 'new_edit',
        diagnosticKind: 'new_edit',
        extraLineCount: 1,
      }),
      makeRegion({ parents: [2, 2], parentEndLines: [2, 2], resultStartLine: 2, resultEndLine: 2, severity: 'medium', resolution: 'keep_ours', diagnosticKind: 'dropped_theirs' }),
      makeRegion({ parents: [3, 3], parentEndLines: [3, 3], resultStartLine: 3, resultEndLine: 3, severity: 'low', resolution: 'both_merged', diagnosticKind: 'both_merged' }),
    ]

    const [, , resRows] = buildThreeWayConflictRows([p1, p2, res], regions, [], simpleBuildRows, { t: t as never })
    expect(resRows[0].reviewAnnotation).toMatchObject({ severityLabel: '未解决', title: '' })
    expect(resRows[1].reviewAnnotation).toMatchObject({ severityLabel: '高危', title: '手动新增代码（1 行）' })
    expect(resRows[2].reviewAnnotation).toMatchObject({ severityLabel: '仅留一侧', title: '仅保留原分支（1 行）' })
    expect(resRows[3].reviewAnnotation).toMatchObject({ severityLabel: '双方融合', title: '' })
  })

  it('keeps multi-hunk remerge conflict blocks highlighted inside buildEnhancedRemergeRows', () => {
    const patch = ['@@ -1,4 +1,3 @@', ' var (', '-<<<<<<< p1', ' A = 1', '@@ -5,6 +4,3 @@', ' P1Only = 4', '-=======', '-A = 1', ' P2Only = 5', '->>>>>>> p2', ' )'].join('\n')
    const region = makeRegion({
      patch: 1,
      resultStartLine: 1,
      resultEndLine: 5,
      resolution: 'both_merged',
      severity: 'low',
      oursLines: ['A = 1', 'M = 9', 'P1Only = 4'],
      theirsLines: ['A = 1', 'P2Only = 5'],
      resolvedLines: ['A = 1', 'M = 9', 'P1Only = 4', 'P2Only = 5'],
      sideLineCounts: [3, 2, 4],
    })
    const t = (key: string) => key
    const { rows } = buildEnhancedRemergeRows(patch, [region], t as never)
    const hunkMeta = rows.find((r) => r.kind === 'meta' && r.text.startsWith('@@ -5,6'))
    expect(hunkMeta?.rowAccent).toBe('low')
    const closeMarker = rows.find((r) => r.text === '->>>>>>> p2')
    expect(closeMarker?.rowAccent).toBe('low')
    const annotatedRows = rows.filter((r) => Boolean(r.reviewAnnotation))
    expect(annotatedRows).toHaveLength(1)
    expect(annotatedRows[0].text).toBe('->>>>>>> p2')
  })
})
