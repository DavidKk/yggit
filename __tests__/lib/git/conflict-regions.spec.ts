import { analyzeRemergePatch, conflictRegions, fileRemergePatch } from '@/lib/git/conflict-regions'
import { createEmptyConflictSummary, mergeConflictSummaries } from '@/lib/git/conflict-types'

function makePatch(file: string, hunks: string[]): string {
  return [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, ...hunks].join('\n')
}

describe('conflict-regions resolution & severity engine', () => {
  it('classifies keep_ours without false new_edit when blank lines or indentation differ', () => {
    const patch = makePatch('src/app.ts', [
      '@@ -1,9 +1,5 @@',
      ' const header = 1',
      '-<<<<<<< p1',
      '-  const a = 1',
      '-  const b = 2',
      '-=======',
      '-const x = 9',
      '->>>>>>> p2',
      '+const a = 1',
      '+',
      '+  const b = 2',
      ' const footer = 2',
    ])

    const analysis = analyzeRemergePatch(patch, ['const header = 1\n  const a = 1\n  const b = 2\nconst footer = 2', 'const header = 1\nconst x = 9\nconst footer = 2'], {
      filePath: 'src/app.ts',
    })

    expect(analysis.regions).toHaveLength(1)
    expect(analysis.regions[0].resolution).toBe('keep_ours')
    expect(analysis.regions[0].severity).toBe('medium')
    expect(analysis.regions[0].droppedSide).toBe('theirs')
    expect(analysis.extraEditLines).toEqual([])
    expect(analysis.summary.highestSeverity).toBe('medium')
    expect(analysis.summary.keepOurs).toBe(1)
    expect(analysis.summary.newEdit).toBe(0)
  })

  it('classifies both_merged accurately when combining both sides and reformatting commas or wrapped lines', () => {
    const patch = makePatch('src/imports.ts', [
      '@@ -1,8 +1,6 @@',
      '-<<<<<<< p1',
      '-import { alpha } from "./a"',
      '-=======',
      '-import { beta } from "./b"',
      '->>>>>>> p2',
      '+import { alpha } from "./a";',
      '+',
      '+import {',
      '+  beta',
      '+} from "./b";',
    ])

    const analysis = analyzeRemergePatch(patch, ['import { alpha } from "./a"', 'import { beta } from "./b"'], {
      filePath: 'src/imports.ts',
    })

    expect(analysis.regions).toHaveLength(1)
    expect(analysis.regions[0].resolution).toBe('both_merged')
    expect(analysis.regions[0].severity).toBe('low')
    expect(analysis.summary.highestSeverity).toBe('low')
    expect(analysis.summary.bothMerged).toBe(1)
  })

  it('detects new_edit (high P1) and out-of-conflict evil merge edits separately inside the same file', () => {
    const patch = makePatch('src/service.ts', [
      '@@ -1,9 +1,7 @@',
      ' export function run() {',
      '-<<<<<<< p1',
      '-  return saveA()',
      '-=======',
      '-  return saveB()',
      '->>>>>>> p2',
      '+  return customFallback()',
      ' }',
      '@@ -20,3 +18,4 @@',
      ' const keep = true',
      '+const sneaky = "evil"',
      ' const tail = false',
    ])

    const analysis = analyzeRemergePatch(patch, ['export function run() {\n  return saveA()\n}\n', 'export function run() {\n  return saveB()\n}\n'], {
      filePath: 'src/service.ts',
    })

    expect(analysis.regions).toHaveLength(1)
    expect(analysis.regions[0].resolution).toBe('new_edit')
    expect(analysis.regions[0].severity).toBe('high')
    expect(analysis.extraEditLines).toEqual([18])
    expect(analysis.summary.newEdit).toBe(1)
    expect(analysis.summary.extraEdits).toBe(1)
    expect(analysis.summary.highestSeverity).toBe('high')
  })

  it('separates adjacent conflict blocks in a single hunk without bleeding resolved lines across blocks', () => {
    const patch = makePatch('src/multi.ts', [
      '@@ -1,14 +1,5 @@',
      '-<<<<<<< p1',
      '-const first = 1',
      '-=======',
      '-const first = 2',
      '->>>>>>> p2',
      '+const first = 1',
      '-<<<<<<< p1',
      '-const second = 1',
      '-=======',
      '-const second = 2',
      '->>>>>>> p2',
      '+const second = 2',
    ])

    const regions = conflictRegions(patch, ['const first = 1\nconst second = 1', 'const first = 2\nconst second = 2'], {
      filePath: 'src/multi.ts',
    })

    expect(regions).toHaveLength(2)
    expect(regions[0].resolution).toBe('keep_ours')
    expect(regions[1].resolution).toBe('keep_theirs')
  })

  it('surfaces untouched committed conflict markers as P0 critical unresolved using resultContent', () => {
    const mergedWithMarkers = ['const a = 1', '<<<<<<< ours', 'const x = 10', '=======', 'const x = 20', '>>>>>>> theirs', 'const b = 2'].join('\n')
    const analysis = analyzeRemergePatch('', ['const a = 1\nconst x = 10\nconst b = 2', 'const a = 1\nconst x = 20\nconst b = 2'], {
      filePath: 'src/broken.ts',
      resultContent: mergedWithMarkers,
    })

    expect(analysis.regions).toHaveLength(1)
    expect(analysis.regions[0].resolution).toBe('unresolved')
    expect(analysis.regions[0].severity).toBe('critical')
    expect(analysis.regions[0].resultStartLine).toBe(1)
    expect(analysis.regions[0].resultEndLine).toBe(5)
    expect(analysis.summary.unresolved).toBe(1)
    expect(analysis.summary.highestSeverity).toBe('critical')
  })

  it('does not falsely flag test/markdown literal conflict markers that already existed in parents', () => {
    const literalFile = ['const sample = `', '<<<<<<< HEAD', 'a', '=======', 'b', '>>>>>>> feat', '`'].join('\n')
    const analysis = analyzeRemergePatch('', [literalFile, literalFile], {
      filePath: '__tests__/fixture.ts',
      resultContent: literalFile,
    })

    expect(analysis.regions).toHaveLength(0)
    expect(analysis.summary.highestSeverity).toBeNull()
  })

  it('downgrades resolved lockfile re-generations to P3 low while still catching unresolved markers in lockfiles', () => {
    const resolvedPatch = makePatch('pnpm-lock.yaml', [
      '@@ -1,6 +1,3 @@',
      '-<<<<<<< p1',
      '-  version: 1.0.0',
      '-=======',
      '-  version: 1.1.0',
      '->>>>>>> p2',
      '+  version: 1.2.0',
      '+  integrity: sha512-fresh',
    ])
    const resolved = analyzeRemergePatch(resolvedPatch, ['', ''], { filePath: 'pnpm-lock.yaml' })
    expect(resolved.regions[0].resolution).toBe('both_merged')
    expect(resolved.regions[0].severity).toBe('low')
    expect(resolved.regions[0].diagnosticKind).toBe('lockfile_resolved')

    const unresolvedPatch = makePatch('pnpm-lock.yaml', [
      '@@ -1,5 +1,5 @@',
      '-<<<<<<< p1',
      '-a',
      '-=======',
      '-b',
      '->>>>>>> p2',
      '+<<<<<<< p1',
      '+a',
      '+=======',
      '+b',
      '+>>>>>>> p2',
    ])
    const unresolved = analyzeRemergePatch(unresolvedPatch, ['', ''], { filePath: 'pnpm-lock.yaml' })
    expect(unresolved.regions[0].resolution).toBe('unresolved')
    expect(unresolved.regions[0].severity).toBe('critical')
  })

  it('aggregates summaries across files and extracts single-file remerge patches cleanly', () => {
    const multiDiff = [
      makePatch('a.ts', ['@@ -1,5 +1,1 @@', '-<<<<<<< p1', '-a', '-=======', '-b', '->>>>>>> p2', '+c']),
      makePatch('b.ts', ['@@ -1,5 +1,1 @@', '-<<<<<<< p1', '-a', '-=======', '-b', '->>>>>>> p2', '+a']),
    ].join('\n')

    const aSummary = analyzeRemergePatch(fileRemergePatch(multiDiff, 'a.ts'), ['a', 'b'], { filePath: 'a.ts' }).summary
    const bSummary = analyzeRemergePatch(fileRemergePatch(multiDiff, 'b.ts'), ['a', 'b'], { filePath: 'b.ts' }).summary
    const merged = mergeConflictSummaries([aSummary, bSummary, createEmptyConflictSummary()])

    expect(merged.highestSeverity).toBe('high')
    expect(merged.newEdit).toBe(1)
    expect(merged.keepOurs).toBe(1)
    expect(merged.high).toBe(1)
    expect(merged.medium).toBe(1)
  })

  it('captures kept lines emitted as unchanged context inside native git --remerge-diff blocks', () => {
    const nativeRemerge = makePatch('src/native.ts', [
      '@@ -1,6 +1,4 @@',
      ' top',
      '-<<<<<<< p1',
      ' const keepFromP1 = true',
      '-=======',
      '-const keepFromP2 = false',
      '->>>>>>> p2',
      ' bottom',
    ])

    const analysis = analyzeRemergePatch(nativeRemerge, ['top\nconst keepFromP1 = true\nbottom', 'top\nconst keepFromP2 = false\nbottom'], {
      filePath: 'src/native.ts',
    })

    expect(analysis.regions).toHaveLength(1)
    expect(analysis.regions[0].resolution).toBe('keep_ours')
    expect(analysis.regions[0].severity).toBe('medium')
    expect(analysis.regions[0].result).toBe(1)
    expect(analysis.regions[0].resolvedLines).toEqual(['const keepFromP1 = true'])
  })

  it('reconstructs conflict blocks split across multiple @@ hunks in --remerge-diff', () => {
    const patch = makePatch('common/grayselect/gray_select.go', [
      '@@ -1,4 +1,3 @@',
      ' var (',
      '-<<<<<<< p1',
      ' A = 1',
      ' B = 2',
      '@@ -6,7 +5,3 @@',
      ' C = 3',
      ' P1Only = 4',
      '-=======',
      '-A = 1',
      '-B = 2',
      '-M = 9',
      '-C = 3',
      ' P2Only = 5',
      '->>>>>>> p2',
      ' )',
    ])
    const p1 = ['var (', 'A = 1', 'B = 2', 'M = 9', 'C = 3', 'P1Only = 4', ')'].join('\n')
    const p2 = ['var (', 'A = 1', 'B = 2', 'M = 9', 'C = 3', 'P2Only = 5', ')'].join('\n')
    const res = ['var (', 'A = 1', 'B = 2', 'M = 9', 'C = 3', 'P1Only = 4', 'P2Only = 5', ')'].join('\n')

    const withResult = analyzeRemergePatch(patch, [p1, p2], {
      filePath: 'common/grayselect/gray_select.go',
      resultContent: res,
    })
    expect(withResult.extraEditLines).toEqual([])
    expect(withResult.regions).toHaveLength(1)
    expect(withResult.regions[0]).toMatchObject({
      resolution: 'both_merged',
      severity: 'low',
      resultStartLine: 1,
      resultEndLine: 6,
      parents: [1, 1],
      parentEndLines: [5, 5],
    })

    const summaryOnly = analyzeRemergePatch(patch, [p1, p2], { filePath: 'common/grayselect/gray_select.go' })
    expect(summaryOnly.extraEditLines).toEqual([])
    expect(summaryOnly.regions).toHaveLength(1)
    expect(summaryOnly.regions[0].resolution).toBe('both_merged')
    expect(summaryOnly.regions[0].resultEndLine).toBe(6)
  })

  it('flags non-conflict dropped incoming lines as Evil Merge (e.g. accidental checkout --ours)', () => {
    const p1 = ['import (', '\t"internal/common/config"', '\t"internal/friday"', '\t"internal/layoutscript"', '\t"internal/navigation"', '\t"internal/refresh"', ')'].join('\n')
    const p2 = ['import (', '\t"internal/aisectionreport"', '\t"internal/common/config"', '\t"internal/navigation"', '\t"internal/refresh"', '\t"internal/risk"', ')'].join('\n')
    const patch = makePatch('main.go', [
      '@@ -1,9 +1,7 @@',
      ' import (',
      '-\t"internal/aisectionreport"',
      ' \t"internal/common/config"',
      '-<<<<<<< 8cc3825',
      '-\t"internal/friday"',
      '-\t"internal/layoutscript"',
      '-=======',
      '->>>>>>> 146413d',
      '+\t"internal/friday"',
      '+\t"internal/layoutscript"',
      ' \t"internal/navigation"',
      ' \t"internal/refresh"',
      '-\t"internal/risk"',
      '+\t"internal/common/config"',
      ' )',
    ])

    const analysis = analyzeRemergePatch(patch, [p1, p2], { filePath: 'main.go' })
    expect(analysis.regions).toHaveLength(1)
    expect(analysis.extraEditLines.length).toBeGreaterThan(0)
    expect(analysis.summary.extraEdits).toBeGreaterThan(0)
    expect(analysis.summary.highestSeverity).toBe('high')
  })
})
