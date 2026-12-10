export interface PartialPatchLine {
  kind: 'add' | 'del' | 'context' | 'meta'
  text: string
  oldNo?: number
  newNo?: number
  beforeNew?: number
}

export interface PartialPatchHunk {
  header: string
  lines: PartialPatchLine[]
}

export interface BuildPartialPatchOptions {
  filePath: string
  hunk: PartialPatchHunk
  direction: 'forward' | 'reverse'
  selectedLineIndices?: ReadonlySet<number> | 'all'
}

interface ParsedHunkRange {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
}

export function parseHunkHeaderRange(header: string): ParsedHunkRange | null {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(header.trim())
  if (!match) return null
  return {
    oldStart: Number(match[1]),
    oldCount: match[2] !== undefined ? Number(match[2]) : 1,
    newStart: Number(match[3]),
    newCount: match[4] !== undefined ? Number(match[4]) : 1,
  }
}

/**
 * Synthesize a single-hunk unified diff patch for applying either an entire hunk
 * or a selected subset of lines (`add` / `del`) cleanly with `git apply`.
 *
 * - `direction: 'forward'`: applies old -> new (e.g., staging unstaged lines onto `.git/index`).
 * - `direction: 'reverse'`: emits a direct current -> old patch (e.g., discarding unstaged lines or unstaging staged lines)
 *   so `git apply --recount` works cleanly without `--reverse` ambiguity.
 */
export function buildPartialPatch({ filePath, hunk, direction, selectedLineIndices = 'all' }: BuildPartialPatchOptions): string | null {
  const normalizedPath = filePath.replace(/^\/+/, '')
  const range = parseHunkHeaderRange(hunk.header)
  if (!normalizedPath || !range) return null

  const isSelected = (idx: number): boolean => selectedLineIndices === 'all' || selectedLineIndices.has(idx)
  const isNewFile = range.oldStart === 0 && range.oldCount === 0
  const body: string[] = []
  let countA = 0
  let countB = 0
  let hasChanges = false
  let lastLineEmitted = false

  for (let i = 0; i < hunk.lines.length; i += 1) {
    const line = hunk.lines[i]
    if (line.kind === 'meta') {
      if (lastLineEmitted) {
        body.push(line.text)
      }
      lastLineEmitted = false
      continue
    }

    if (line.kind === 'context') {
      body.push(` ${line.text}`)
      countA += 1
      countB += 1
      lastLineEmitted = true
      continue
    }

    if (direction === 'forward') {
      if (line.kind === 'add') {
        if (isSelected(i)) {
          body.push(`+${line.text}`)
          countB += 1
          hasChanges = true
          lastLineEmitted = true
        } else {
          lastLineEmitted = false
        }
      } else if (line.kind === 'del') {
        if (isSelected(i)) {
          body.push(`-${line.text}`)
          countA += 1
          hasChanges = true
          lastLineEmitted = true
        } else {
          body.push(` ${line.text}`)
          countA += 1
          countB += 1
          lastLineEmitted = true
        }
      }
    } else {
      // Reverse direction: build forward diff from current (worktree/index) back to base (index/HEAD)
      if (line.kind === 'add') {
        if (isSelected(i)) {
          body.push(`-${line.text}`)
          countA += 1
          hasChanges = true
          lastLineEmitted = true
        } else {
          body.push(` ${line.text}`)
          countA += 1
          countB += 1
          lastLineEmitted = true
        }
      } else if (line.kind === 'del') {
        if (isSelected(i)) {
          body.push(`+${line.text}`)
          countB += 1
          hasChanges = true
          lastLineEmitted = true
        } else {
          lastLineEmitted = false
        }
      }
    }
  }

  if (!hasChanges) return null

  const headers = [`diff --git a/${normalizedPath} b/${normalizedPath}`]
  let startA: number
  let startB: number

  if (direction === 'forward' && isNewFile) {
    headers.push('new file mode 100644', '--- /dev/null', `+++ b/${normalizedPath}`)
    startA = 0
    startB = countB > 0 ? Math.max(1, range.newStart) : 0
  } else if (direction === 'reverse' && isNewFile && countB === 0) {
    headers.push('deleted file mode 100644', `--- a/${normalizedPath}`, '+++ /dev/null')
    startA = countA > 0 ? Math.max(1, range.newStart) : 0
    startB = 0
  } else if (direction === 'reverse') {
    headers.push(`--- a/${normalizedPath}`, `+++ b/${normalizedPath}`)
    startA = countA > 0 ? Math.max(1, range.newStart) : range.newStart
    startB = countB > 0 ? Math.max(1, range.oldStart || 1) : range.oldStart
  } else {
    headers.push(`--- a/${normalizedPath}`, `+++ b/${normalizedPath}`)
    startA = countA > 0 ? Math.max(1, range.oldStart) : range.oldStart
    startB = countB > 0 ? Math.max(1, range.newStart) : range.newStart
  }

  return `${[...headers, `@@ -${startA},${countA} +${startB},${countB} @@`, ...body].join('\n')}\n`
}
