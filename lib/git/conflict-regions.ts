import {
  type ConflictDiagnosticKind,
  type ConflictResolutionKind,
  type ConflictSeverity,
  type ConflictSummaryCounts,
  createEmptyConflictSummary,
  isLockOrGeneratedConflictFile,
  maxConflictSeverity,
  mergeConflictSummaries,
  severityForResolution,
} from '@/lib/git/conflict-types'

export type ConflictRegion = {
  parents: [number, number]
  result: number
  patch: number
  parentEndLines: [number, number]
  resultStartLine: number
  resultEndLine: number
  resolution: ConflictResolutionKind
  severity: ConflictSeverity
  droppedSide?: 'ours' | 'theirs'
  sideLineCounts: [number, number, number]
  extraLineCount: number
  diagnosticKind: ConflictDiagnosticKind
  oursLines: string[]
  theirsLines: string[]
  resolvedLines: string[]
}

export interface RemergeAnalysisResult {
  regions: ConflictRegion[]
  extraEditLines: number[]
  summary: ConflictSummaryCounts
}

const TOKEN_RE = /[A-Za-z0-9_$\u4e00-\u9fff]+/g

function normalizeLine(line: string): string {
  return line.replace(/\r/g, '').trim()
}

function normalizeLooseLine(line: string): string {
  return normalizeLine(line)
    .replace(/[,;]+$/, '')
    .trim()
}

function nonEmptyLooseLines(lines: string[]): string[] {
  return lines.map(normalizeLooseLine).filter(Boolean)
}

function isPureCommentLine(line: string): boolean {
  const trimmed = normalizeLine(line)
  if (!trimmed) return true
  return trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/') || trimmed.startsWith('<!--')
}

function extractTokens(lines: string[]): Set<string> {
  const tokens = new Set<string>()
  for (const line of lines) {
    if (isPureCommentLine(line)) continue
    const matches = line.match(TOKEN_RE)
    if (matches) {
      for (const token of matches) tokens.add(token)
    }
  }
  return tokens
}

function listsLooselyEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((line, index) => line === b[index])
}

/** Detects balanced Git conflict marker blocks (`<<<<<<<` / `=======` / `>>>>>>>`) in text content. */
export function containsConflictMarkers(content: string): boolean {
  return findBalancedConflictBlocks(content).length > 0
}

export interface UnresolvedMarkerBlock {
  startLine: number
  endLine: number
  oursLines: string[]
  theirsLines: string[]
  rawLines: string[]
}

/** Locate all balanced conflict marker blocks in committed or working tree file content. */
export function findBalancedConflictBlocks(content: string): UnresolvedMarkerBlock[] {
  const lines = content.split(/\r?\n/)
  const blocks: UnresolvedMarkerBlock[] = []
  let startLine = -1
  let width = 0
  let section: 'ours' | 'base' | 'theirs' = 'ours'
  let oursLines: string[] = []
  let theirsLines: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const start = line.match(/^(<{7,})(?: .*)?$/)
    if (start) {
      startLine = i
      width = start[1].length
      section = 'ours'
      oursLines = []
      theirsLines = []
      continue
    }
    if (!width) continue
    if (/^\|{7,}(?: .*)?$/.test(line) && line.startsWith('|'.repeat(width))) {
      section = 'base'
      continue
    }
    if (line === '='.repeat(width)) {
      section = 'theirs'
      continue
    }
    if (new RegExp(`^>{${width}}(?: .*)?$`).test(line)) {
      if (section === 'theirs') {
        blocks.push({
          startLine,
          endLine: i,
          oursLines,
          theirsLines,
          rawLines: lines.slice(startLine, i + 1),
        })
      }
      width = 0
      startLine = -1
      continue
    }
    if (section === 'ours') oursLines.push(line)
    else if (section === 'theirs') theirsLines.push(line)
  }
  return blocks
}

export function remergeHeaderPath(line: string): string | undefined {
  if (!/^(?:\+\+\+|---) /.test(line)) return undefined
  const value = line.slice(4).replace(/\t$/, '')
  let decoded = value
  if (value.startsWith('"')) {
    try {
      decoded = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  return /^[ab]\//.test(decoded) ? decoded.slice(2) : undefined
}

export function fileRemergePatch(diff: string, path: string): string {
  return diff.split(/(?=^diff --git )/m).find((part) => part.split(/\r?\n/).some((line) => remergeHeaderPath(line) === path)) ?? ''
}

function classifyRegionResolution(params: { oursRaw: string[]; theirsRaw: string[]; baseRaw: string[]; resolvedRaw: string[]; contextLines: string[]; filePath?: string }): {
  resolution: ConflictResolutionKind
  severity: ConflictSeverity
  droppedSide?: 'ours' | 'theirs'
  extraLineCount: number
  diagnosticKind: ConflictDiagnosticKind
  sideLineCounts: [number, number, number]
} {
  const { oursRaw, theirsRaw, baseRaw, resolvedRaw, contextLines, filePath } = params
  const ours = nonEmptyLooseLines(oursRaw)
  const theirs = nonEmptyLooseLines(theirsRaw)
  const base = nonEmptyLooseLines(baseRaw)
  const resolved = nonEmptyLooseLines(resolvedRaw)
  const sideLineCounts: [number, number, number] = [ours.length, theirs.length, resolved.length]

  if (containsConflictMarkers(resolvedRaw.join('\n'))) {
    return { resolution: 'unresolved', severity: 'critical', extraLineCount: 0, diagnosticKind: 'unresolved', sideLineCounts }
  }

  if (filePath && isLockOrGeneratedConflictFile(filePath)) {
    return { resolution: 'both_merged', severity: 'low', extraLineCount: 0, diagnosticKind: 'lockfile_resolved', sideLineCounts }
  }

  const sameAsOurs = listsLooselyEqual(resolved, ours)
  const sameAsTheirs = listsLooselyEqual(resolved, theirs)

  if (sameAsOurs && sameAsTheirs) {
    return { resolution: 'both_merged', severity: 'low', extraLineCount: 0, diagnosticKind: 'both_merged', sideLineCounts }
  }
  if (sameAsOurs) {
    return { resolution: 'keep_ours', severity: 'medium', droppedSide: 'theirs', extraLineCount: 0, diagnosticKind: 'dropped_theirs', sideLineCounts }
  }
  if (sameAsTheirs) {
    return { resolution: 'keep_theirs', severity: 'medium', droppedSide: 'ours', extraLineCount: 0, diagnosticKind: 'dropped_ours', sideLineCounts }
  }

  const oursSet = new Set(ours)
  const theirsSet = new Set(theirs)
  const baseSet = new Set(base)
  const contextSet = new Set(nonEmptyLooseLines(contextLines))
  const tokenPool = extractTokens([...oursRaw, ...theirsRaw, ...baseRaw, ...contextLines])

  let usedOurs = false
  let usedTheirs = false
  let newCodeLineCount = 0

  for (const rawLine of resolvedRaw) {
    const loose = normalizeLooseLine(rawLine)
    if (!loose || isPureCommentLine(rawLine)) continue

    const inOurs = oursSet.has(loose)
    const inTheirs = theirsSet.has(loose)
    const inBaseOrContext = baseSet.has(loose) || contextSet.has(loose)

    if (inOurs && !inTheirs && !inBaseOrContext) usedOurs = true
    if (inTheirs && !inOurs && !inBaseOrContext) usedTheirs = true
    if (inOurs || inTheirs || inBaseOrContext) continue

    const lineTokens = rawLine.match(TOKEN_RE) ?? []
    const allTokensKnown = lineTokens.length > 0 && lineTokens.every((token) => tokenPool.has(token))
    if (allTokensKnown) {
      const oursTokens = extractTokens(oursRaw)
      const theirsTokens = extractTokens(theirsRaw)
      if (lineTokens.some((token) => oursTokens.has(token) && !theirsTokens.has(token))) usedOurs = true
      if (lineTokens.some((token) => theirsTokens.has(token) && !oursTokens.has(token))) usedTheirs = true
    } else {
      newCodeLineCount += 1
    }
  }

  if (newCodeLineCount > 0 || (resolved.length === 0 && (ours.length > 0 || theirs.length > 0))) {
    return {
      resolution: 'new_edit',
      severity: 'high',
      extraLineCount: Math.max(1, newCodeLineCount),
      diagnosticKind: 'new_edit',
      sideLineCounts,
    }
  }

  if (usedOurs && usedTheirs) {
    return { resolution: 'both_merged', severity: 'low', extraLineCount: 0, diagnosticKind: 'both_merged', sideLineCounts }
  }
  if (usedOurs && !usedTheirs) {
    return { resolution: 'keep_ours', severity: 'medium', droppedSide: 'theirs', extraLineCount: 0, diagnosticKind: 'dropped_theirs', sideLineCounts }
  }
  if (usedTheirs && !usedOurs) {
    return { resolution: 'keep_theirs', severity: 'medium', droppedSide: 'ours', extraLineCount: 0, diagnosticKind: 'dropped_ours', sideLineCounts }
  }

  return { resolution: 'both_merged', severity: 'low', extraLineCount: 0, diagnosticKind: 'both_merged', sideLineCounts }
}

function summarizeAnalysis(regions: ConflictRegion[], extraEditLines: number[], filePath?: string): ConflictSummaryCounts {
  const summary = createEmptyConflictSummary()
  for (const region of regions) {
    summary[region.severity] += 1
    summary.highestSeverity = maxConflictSeverity(summary.highestSeverity, region.severity)
    switch (region.resolution) {
      case 'unresolved':
        summary.unresolved += 1
        break
      case 'new_edit':
        summary.newEdit += 1
        break
      case 'keep_ours':
        summary.keepOurs += 1
        break
      case 'keep_theirs':
        summary.keepTheirs += 1
        break
      case 'both_merged':
        summary.bothMerged += 1
        break
    }
  }

  const isGenerated = Boolean(filePath && isLockOrGeneratedConflictFile(filePath))
  if (extraEditLines.length > 0 && !isGenerated) {
    summary.extraEdits = extraEditLines.length
    summary.high += 1
    summary.highestSeverity = maxConflictSeverity(summary.highestSeverity, 'high')
  }
  return summary
}

/**
 * Parse a remerge diff patch for a single file, classifying every conflict block
 * (`unresolved` / `new_edit` / `keep_ours` / `keep_theirs` / `both_merged`),
 * out-of-conflict extra edits (Evil Merge lines), and P0-P3 severity totals.
 */
export function analyzeRemergePatch(patch: string, parentContents: [string, string], options?: { filePath?: string; resultContent?: string }): RemergeAnalysisResult {
  const parents = parentContents.map((content) => content.replace(/\r?\n$/, '').split(/\r?\n/))
  const resultLines = options?.resultContent !== undefined ? options.resultContent.replace(/\r?\n$/, '').split(/\r?\n/) : undefined
  const cursors = [0, 0]
  const regions: ConflictRegion[] = []
  const extraEditLines: number[] = []
  const isGenerated = Boolean(options?.filePath && isLockOrGeneratedConflictFile(options.filePath))

  let newLine = 0
  let recentContext: string[] = []
  let activeMarker:
    | {
        sides: [string[], string[], string[]]
        side: 0 | 1 | 2
        patch: number
        resultStartLine: number
        beforeContext: string[]
        inlineResolved: string[]
        skippedResolved: number
      }
    | undefined
  let pendingRegion:
    | {
        parents: [number, number]
        parentEndLines: [number, number]
        oursRaw: string[]
        theirsRaw: string[]
        baseRaw: string[]
        beforeContext: string[]
        patch: number
        resultStartLine: number
        resolvedRaw: string[]
        skippedResolved: number
      }
    | undefined

  const findSequence = (source: string[], seq: string[], startAt: number): number => {
    if (!seq.length) return -1
    for (let index = startAt; index <= source.length - seq.length; index++) {
      if (seq.every((line, offset) => source[index + offset] === line)) return index
    }
    return -1
  }

  const locate = (side: number, lines: string[], beforeContext: string[]): [number, number] => {
    const source = parents[side]
    const span = Math.max(0, lines.length - 1)
    if (lines.length > 0 && beforeContext.length > 0) {
      for (let len = Math.min(beforeContext.length, 3); len >= 1; len--) {
        const sub = beforeContext.slice(beforeContext.length - len)
        const combined = [...sub, ...lines]
        let idx = findSequence(source, combined, cursors[side])
        if (idx < 0 && cursors[side] > 0) idx = findSequence(source, combined, 0)
        if (idx >= 0) {
          const matchStart = idx + len
          cursors[side] = matchStart + 1
          return [matchStart, matchStart + span]
        }
      }
    }
    if (lines.length > 0) {
      let idx = findSequence(source, lines, cursors[side])
      if (idx < 0 && cursors[side] > 0) idx = findSequence(source, lines, 0)
      if (idx >= 0) {
        cursors[side] = idx + 1
        return [idx, idx + span]
      }
      for (let len = Math.min(lines.length - 1, 6); len >= 1; len--) {
        const prefix = lines.slice(0, len)
        idx = findSequence(source, prefix, cursors[side])
        if (idx < 0 && cursors[side] > 0) idx = findSequence(source, prefix, 0)
        if (idx >= 0) {
          cursors[side] = idx + 1
          return [idx, Math.min(source.length - 1, idx + span)]
        }
      }
    }
    if (beforeContext.length > 0) {
      for (let len = Math.min(beforeContext.length, 3); len >= 1; len--) {
        const sub = beforeContext.slice(beforeContext.length - len)
        let idx = findSequence(source, sub, cursors[side])
        if (idx < 0 && cursors[side] > 0) idx = findSequence(source, sub, 0)
        if (idx >= 0) {
          cursors[side] = idx + len
          const pos = Math.min(Math.max(0, source.length - 1), idx + len)
          return [pos, pos]
        }
      }
    }
    const pos = Math.min(cursors[side], Math.max(0, source.length - 1))
    return [pos, pos]
  }

  const finalizePendingRegion = (afterContext: string[]) => {
    if (!pendingRegion) return
    const target = pendingRegion
    pendingRegion = undefined
    const classification = classifyRegionResolution({
      oursRaw: target.oursRaw,
      theirsRaw: target.theirsRaw,
      baseRaw: target.baseRaw,
      resolvedRaw: target.resolvedRaw,
      contextLines: [...target.beforeContext, ...afterContext],
      filePath: options?.filePath,
    })
    const totalResolvedLines = target.resolvedRaw.length + target.skippedResolved
    const resultEndLine = totalResolvedLines > 0 ? target.resultStartLine + totalResolvedLines - 1 : target.resultStartLine
    regions.push({
      parents: target.parents,
      parentEndLines: target.parentEndLines,
      result: target.resultStartLine,
      resultStartLine: target.resultStartLine,
      resultEndLine,
      patch: target.patch,
      resolution: classification.resolution,
      severity: severityForResolution(classification.resolution),
      droppedSide: classification.droppedSide,
      sideLineCounts: classification.sideLineCounts,
      extraLineCount: classification.extraLineCount,
      diagnosticKind: classification.diagnosticKind,
      oursLines: target.oursRaw,
      theirsLines: target.theirsRaw,
      resolvedLines: target.resolvedRaw,
    })
  }

  patch.split(/\r?\n/).forEach((line, index) => {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line)
    if (hunk) {
      const nextNewLine = Math.max(0, Number(hunk[1]) - 1)
      if (activeMarker) {
        // Git --remerge-diff can split a large conflict block across multiple `@@` hunks when
        // identical unchanged lines appear in the middle; keep `activeMarker` open and bridge the gap.
        const gap = Math.max(0, nextNewLine - newLine)
        if (gap > 0) {
          if (resultLines) {
            const bridged = resultLines.slice(newLine, nextNewLine)
            activeMarker.sides[activeMarker.side].push(...bridged)
            activeMarker.inlineResolved.push(...bridged)
            if (bridged.length < gap) {
              activeMarker.skippedResolved += gap - bridged.length
            }
          } else {
            activeMarker.skippedResolved += gap
          }
        }
        newLine = nextNewLine
        recentContext = []
        return
      }
      finalizePendingRegion([])
      newLine = nextNewLine
      recentContext = []
      return
    }
    if (line.startsWith('diff --git ') || line.startsWith('---') || line.startsWith('+++')) {
      finalizePendingRegion([])
      if (line.startsWith('diff --git ')) activeMarker = undefined
      return
    }

    if (/^-<{7}(?: |$)/.test(line)) {
      finalizePendingRegion([])
      activeMarker = {
        sides: [[], [], []],
        side: 0,
        patch: index,
        resultStartLine: newLine,
        beforeContext: [...recentContext],
        inlineResolved: [],
        skippedResolved: 0,
      }
      return
    }
    if (activeMarker && /^-={7}$/.test(line)) {
      activeMarker.side = 1
      return
    }
    if (activeMarker && /^-\|{7}(?: |$)/.test(line)) {
      activeMarker.side = 2
      return
    }
    if (activeMarker && /^->{7}(?: |$)/.test(line)) {
      const [p0Start, p0End] = locate(0, activeMarker.sides[0], activeMarker.beforeContext)
      const [p1Start, p1End] = locate(1, activeMarker.sides[1], activeMarker.beforeContext)
      pendingRegion = {
        parents: [p0Start, p1Start],
        parentEndLines: [p0End, p1End],
        oursRaw: activeMarker.sides[0],
        theirsRaw: activeMarker.sides[1],
        baseRaw: activeMarker.sides[2],
        beforeContext: activeMarker.beforeContext,
        patch: activeMarker.patch,
        resultStartLine: activeMarker.resultStartLine,
        resolvedRaw: [...activeMarker.inlineResolved],
        skippedResolved: activeMarker.skippedResolved,
      }
      activeMarker = undefined
      return
    }

    if (activeMarker) {
      if (line.startsWith('-')) {
        activeMarker.sides[activeMarker.side].push(line.slice(1))
      } else if (line.startsWith(' ')) {
        const text = line.slice(1)
        activeMarker.sides[activeMarker.side].push(text)
        activeMarker.inlineResolved.push(text)
        newLine++
      } else if (line.startsWith('+') && !line.startsWith('+++')) {
        activeMarker.inlineResolved.push(line.slice(1))
        newLine++
      }
      return
    }

    if (pendingRegion) {
      if (line.startsWith('+')) {
        pendingRegion.resolvedRaw.push(line.slice(1))
        newLine++
        return
      }
      if (line.startsWith(' ')) {
        const ctx = line.slice(1)
        finalizePendingRegion([ctx])
        recentContext.push(ctx)
        if (recentContext.length > 5) recentContext.shift()
        newLine++
        return
      }
      finalizePendingRegion([])
    }

    if (line.startsWith(' ')) {
      recentContext.push(line.slice(1))
      if (recentContext.length > 5) recentContext.shift()
      newLine++
      return
    }

    if (line.startsWith('+') || line.startsWith('-')) {
      const content = line.slice(1)
      if (!isGenerated && normalizeLine(content) && !isPureCommentLine(content)) {
        extraEditLines.push(line.startsWith('+') ? newLine : Math.max(0, newLine - 1))
      }
      if (line.startsWith('+')) newLine++
    }
  })

  finalizePendingRegion([])

  // Ensure untouched committed conflict markers (which may yield empty hunks in `--remerge-diff`) are always surfaced as P0 unresolved.
  if (options?.resultContent && containsConflictMarkers(options.resultContent)) {
    const parentLiteralLeft = containsConflictMarkers(parentContents[0])
    const parentLiteralRight = containsConflictMarkers(parentContents[1])
    if (!parentLiteralLeft && !parentLiteralRight) {
      const blocks = findBalancedConflictBlocks(options.resultContent)
      for (const block of blocks) {
        const covered = regions.some((existing) => existing.resolution === 'unresolved' && block.startLine <= existing.resultEndLine && block.endLine >= existing.resultStartLine)
        if (covered) continue
        const [p0Start, p0End] = locate(0, block.oursLines, [])
        const [p1Start, p1End] = locate(1, block.theirsLines, [])
        regions.push({
          parents: [p0Start, p1Start],
          parentEndLines: [p0End, p1End],
          result: block.startLine,
          resultStartLine: block.startLine,
          resultEndLine: block.endLine,
          patch: regions[0]?.patch ?? 0,
          resolution: 'unresolved',
          severity: 'critical',
          sideLineCounts: [nonEmptyLooseLines(block.oursLines).length, nonEmptyLooseLines(block.theirsLines).length, block.rawLines.length],
          extraLineCount: 0,
          diagnosticKind: 'unresolved',
          oursLines: block.oursLines,
          theirsLines: block.theirsLines,
          resolvedLines: block.rawLines,
        })
      }
      regions.sort((a, b) => a.resultStartLine - b.resultStartLine)
    }
  }

  return {
    regions,
    extraEditLines,
    summary: summarizeAnalysis(regions, extraEditLines, options?.filePath),
  }
}

/** Locate conflict blocks and classify each region's resolution kind & P0-P3 severity. */
export function conflictRegions(patch: string, parentContents: [string, string], options?: { filePath?: string; resultContent?: string }): ConflictRegion[] {
  return analyzeRemergePatch(patch, parentContents, options).regions
}

/** Build a summary entry for structural/binary/deletion or fallback unresolved file conflicts. */
export function buildStructuralConflictSummary(isUnresolved = false): ConflictSummaryCounts {
  const summary = createEmptyConflictSummary()
  if (isUnresolved) {
    summary.critical = 1
    summary.unresolved = 1
    summary.highestSeverity = 'critical'
  } else {
    summary.high = 1
    summary.structural = 1
    summary.highestSeverity = 'high'
  }
  return summary
}

/** Index per-file patches from a multi-file remerge diff in linear time. */
export function indexRemergePatchesByFile(diff: string): Map<string, string> {
  const byFile = new Map<string, string>()
  if (!diff) return byFile
  for (const part of diff.split(/(?=^diff --git )/m)) {
    const lines = part.split(/\r?\n/)
    for (const line of lines) {
      const path = remergeHeaderPath(line)
      if (path) {
        byFile.set(path, part)
        break
      }
    }
  }
  return byFile
}

/** Compute per-file and commit-level 4-tier conflict severity summaries from a remerge diff. */
export function summarizeCommitConflicts(params: {
  conflictFiles: string[]
  remergeDiff: string
  unresolvedFiles?: string[] | null
  structuralFiles?: Set<string>
  resultContentsByFile?: Record<string, string>
  parentContentsByFile?: Record<string, [string, string]>
}): {
  fileResolutions: Record<string, ConflictSummaryCounts>
  resolutionSummary: ConflictSummaryCounts
} {
  const patchByFile = indexRemergePatchesByFile(params.remergeDiff)
  const unresolvedSet = new Set(params.unresolvedFiles ?? [])
  const fileResolutions: Record<string, ConflictSummaryCounts> = {}

  for (const file of params.conflictFiles) {
    const isUnresolved = unresolvedSet.has(file)
    const patch = patchByFile.get(file) ?? ''
    const resultContent = params.resultContentsByFile?.[file]
    if (params.structuralFiles?.has(file) && !isUnresolved) {
      fileResolutions[file] = buildStructuralConflictSummary(false)
      continue
    }
    if (!patch && !resultContent) {
      fileResolutions[file] = buildStructuralConflictSummary(isUnresolved)
      continue
    }
    const analysis = analyzeRemergePatch(patch, params.parentContentsByFile?.[file] ?? ['', ''], {
      filePath: file,
      resultContent,
    })
    let summary = analysis.summary
    if (!summary.highestSeverity) {
      summary = buildStructuralConflictSummary(isUnresolved)
    } else if (isUnresolved && summary.unresolved === 0) {
      summary = {
        ...summary,
        critical: summary.critical + 1,
        unresolved: summary.unresolved + 1,
        highestSeverity: 'critical',
      }
    }
    fileResolutions[file] = summary
  }

  return {
    fileResolutions,
    resolutionSummary: mergeConflictSummaries(Object.values(fileResolutions)),
  }
}

/**
 * Analyze raw text containing balanced Git conflict markers (`<<<<<<<` / `=======` / `>>>>>>>`)
 * against parent 1 & parent 2 file contents (used for virtual `merge-tree` conflict previews).
 */
export function buildRegionsFromConflictMarkers(content: string, parentContents: [string, string], options?: { filePath?: string }): RemergeAnalysisResult {
  const blocks = findBalancedConflictBlocks(content)
  if (blocks.length === 0) {
    return { regions: [], extraEditLines: [], summary: createEmptyConflictSummary() }
  }

  const parents = parentContents.map((text) => text.replace(/\r?\n$/, '').split(/\r?\n/))
  const cursors: [number, number] = [0, 0]
  const locateBlockSide = (side: 0 | 1, seq: string[]): [number, number] => {
    const source = parents[side]
    if (source.length === 0 || seq.length === 0) {
      const pos = Math.min(cursors[side], Math.max(0, source.length - 1))
      return [pos, pos]
    }
    for (let index = cursors[side]; index <= source.length - seq.length; index++) {
      if (seq.every((line, offset) => source[index + offset] === line)) {
        cursors[side] = index + seq.length
        return [index, index + seq.length - 1]
      }
    }
    for (let index = 0; index < cursors[side] && index <= source.length - seq.length; index++) {
      if (seq.every((line, offset) => source[index + offset] === line)) {
        cursors[side] = index + seq.length
        return [index, index + seq.length - 1]
      }
    }
    const pos = Math.min(cursors[side], Math.max(0, source.length - 1))
    return [pos, pos]
  }

  const regions: ConflictRegion[] = blocks.map((block) => {
    const [p1Start, p1End] = locateBlockSide(0, block.oursLines)
    const [p2Start, p2End] = locateBlockSide(1, block.theirsLines)
    return {
      parents: [p1Start, p2Start],
      parentEndLines: [p1End, p2End],
      result: block.startLine,
      resultStartLine: block.startLine,
      resultEndLine: block.endLine,
      patch: block.startLine,
      resolution: 'unresolved',
      severity: 'critical',
      diagnosticKind: 'unresolved',
      sideLineCounts: [block.oursLines.length, block.theirsLines.length, block.rawLines.length],
      extraLineCount: 0,
      oursLines: block.oursLines,
      theirsLines: block.theirsLines,
      resolvedLines: block.rawLines,
    }
  })

  return {
    regions,
    extraEditLines: [],
    summary: summarizeAnalysis(regions, [], options?.filePath),
  }
}
