export interface MarkdownFrontmatterEntry {
  key: string
  value: string
  items?: string[]
  nestedEntries?: Array<{ key: string; value: string }>
  preserveLineBreaks?: boolean
}

const TOP_LEVEL_KEY_RE = /^([A-Za-z0-9_.-]+)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2) {
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function parseInlineYamlArray(raw: string): string[] | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null
  const inner = trimmed.slice(1, -1).trim()
  if (!inner) return []
  return inner
    .split(',')
    .map((part) => unquoteYamlScalar(part))
    .filter(Boolean)
}

function countLeadingSpaces(line: string): number {
  let count = 0
  for (let i = 0; i < line.length; i++) {
    if (line[i] === ' ') count += 1
    else if (line[i] === '\t') count += 2
    else break
  }
  return count
}

function dedentLines(lines: string[]): string[] {
  let minIndent = Number.POSITIVE_INFINITY
  for (const line of lines) {
    if (!line.trim()) continue
    minIndent = Math.min(minIndent, countLeadingSpaces(line))
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return lines.map((l) => l.trimEnd())
  }
  return lines.map((line) => {
    if (!line.trim()) return ''
    let removed = 0
    let idx = 0
    while (idx < line.length && removed < minIndent) {
      if (line[idx] === ' ') {
        removed += 1
        idx += 1
      } else if (line[idx] === '\t') {
        removed += 2
        idx += 1
      } else {
        break
      }
    }
    return line.slice(idx).trimEnd()
  })
}

function foldYamlBlockLines(lines: string[]): string {
  const dedented = dedentLines(lines)
  const paragraphs: string[] = []
  let current: string[] = []
  for (const line of dedented) {
    const trimmed = line.trim()
    if (!trimmed) {
      if (current.length > 0) {
        paragraphs.push(current.join(' '))
        current = []
      }
    } else {
      current.push(trimmed)
    }
  }
  if (current.length > 0) {
    paragraphs.push(current.join(' '))
  }
  return paragraphs.join('\n\n').trim()
}

export function splitMarkdownFrontmatter(raw: string): {
  frontmatter: MarkdownFrontmatterEntry[]
  body: string
  prefixLineCount: number
} {
  const match = raw.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/)
  if (!match) return { frontmatter: [], body: raw, prefixLineCount: 0 }

  const yamlBlock = match[1]
  const rawLines = yamlBlock.split(/\r?\n/)

  // Validate that every unindented non-empty, non-comment line is either a top-level `key:` or a `- item` list continuation.
  let hasTopLevelKey = false
  for (const line of rawLines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = countLeadingSpaces(line)
    if (indent === 0) {
      if (TOP_LEVEL_KEY_RE.test(line)) {
        hasTopLevelKey = true
      } else if (!trimmed.startsWith('- ')) {
        return { frontmatter: [], body: raw, prefixLineCount: 0 }
      }
    }
  }

  if (!hasTopLevelKey) {
    return { frontmatter: [], body: raw, prefixLineCount: 0 }
  }

  const frontmatter: MarkdownFrontmatterEntry[] = []
  let i = 0
  while (i < rawLines.length) {
    const line = rawLines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1
      continue
    }

    const keyMatch = countLeadingSpaces(line) === 0 ? TOP_LEVEL_KEY_RE.exec(line) : null
    if (!keyMatch) {
      i += 1
      continue
    }

    const key = keyMatch[1].trim()
    const rest = (keyMatch[2] ?? '').trim()
    i += 1

    // Collect subsequent indented lines (or unindented `- ` list items directly under `key:`) belonging to this key.
    const childLines: string[] = []
    while (i < rawLines.length) {
      const nextLine = rawLines[i]
      const nextTrimmed = nextLine.trim()
      if (!nextTrimmed) {
        childLines.push(nextLine)
        i += 1
        continue
      }
      const nextIndent = countLeadingSpaces(nextLine)
      if (nextIndent > 0 || (!rest && nextTrimmed.startsWith('- '))) {
        childLines.push(nextLine)
        i += 1
      } else {
        break
      }
    }

    // Trim trailing blank lines from childLines.
    while (childLines.length > 0 && !childLines[childLines.length - 1].trim()) {
      childLines.pop()
    }

    // Case 1: YAML block scalar (`>`, `>-`, `>+`, `|`, `|-`, `|+`)
    if (/^[>|][+-]?$/.test(rest)) {
      const isLiteral = rest.startsWith('|')
      const blockText = isLiteral ? dedentLines(childLines).join('\n').trim() : foldYamlBlockLines(childLines)
      if (blockText) {
        frontmatter.push({
          key,
          value: blockText,
          preserveLineBreaks: isLiteral || blockText.includes('\n'),
        })
      }
      continue
    }

    // Case 2: Inline array `key: [a, b, c]`
    const inlineArray = rest ? parseInlineYamlArray(rest) : null
    if (inlineArray !== null) {
      if (inlineArray.length > 0) {
        frontmatter.push({
          key,
          value: inlineArray.join(', '),
          items: inlineArray,
        })
      }
      continue
    }

    // Case 3: No inline value (`key:`), inspect child lines for list, nested map, or folded text.
    if (!rest && childLines.length > 0) {
      const nonEmptyChildren = childLines.filter((l) => l.trim() && !l.trim().startsWith('#'))
      if (nonEmptyChildren.length > 0 && nonEmptyChildren.every((l) => l.trim().startsWith('- '))) {
        const items = nonEmptyChildren.map((l) => unquoteYamlScalar(l.trim().slice(2))).filter(Boolean)
        if (items.length > 0) {
          frontmatter.push({
            key,
            value: items.join(', '),
            items,
          })
        }
        continue
      }

      const nestedEntries: Array<{ key: string; value: string }> = []
      const dedented = dedentLines(nonEmptyChildren)
      const allKeyValues =
        dedented.length > 0 &&
        dedented.every((l) => {
          const m = TOP_LEVEL_KEY_RE.exec(l)
          return Boolean(m && (m[2] ?? '').trim())
        })

      if (allKeyValues) {
        for (const l of dedented) {
          const m = TOP_LEVEL_KEY_RE.exec(l)
          if (m) {
            const subKey = m[1].trim()
            const subVal = unquoteYamlScalar(m[2] ?? '')
            if (subKey && subVal) nestedEntries.push({ key: subKey, value: subVal })
          }
        }
        if (nestedEntries.length > 0) {
          frontmatter.push({
            key,
            value: nestedEntries.map((e) => `${e.key}: ${e.value}`).join(', '),
            nestedEntries,
          })
          continue
        }
      }

      const folded = foldYamlBlockLines(childLines)
      if (folded) {
        frontmatter.push({
          key,
          value: folded,
          preserveLineBreaks: folded.includes('\n'),
        })
      }
      continue
    }

    // Case 4: Single-line value (possibly with indented plain continuation lines)
    if (rest) {
      const firstPart = unquoteYamlScalar(rest)
      const continuation = childLines.length > 0 ? foldYamlBlockLines(childLines) : ''
      const combined = continuation ? `${firstPart} ${continuation}`.trim() : firstPart
      if (combined) {
        frontmatter.push({
          key,
          value: combined,
        })
      }
    }
  }

  const body = match[2]
  const prefix = raw.slice(0, raw.length - body.length)
  const prefixLineCount = (prefix.match(/\n/g) || []).length
  return { frontmatter, body, prefixLineCount }
}
