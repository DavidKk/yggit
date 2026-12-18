import type { GitCommitAttribution } from '@/lib/git/types'

const TRAILER_LINE_RE = /^([A-Za-z][A-Za-z0-9-]*)\s*:\s*(.+)$/

const KNOWN_AGENT_NAME_PATTERNS: Array<{ re: RegExp; name: string }> = [
  { re: /\byggi[-_ ]?specialist\b/i, name: 'yggi-specialist' },
  { re: /\byggi\b|\byggit\b/i, name: 'yggi' },
  { re: /\bclaude[-_ ]?code\b/i, name: 'claude-code' },
  { re: /\bclaude\b|noreply@anthropic\.com/i, name: 'claude' },
  { re: /\bcodex\b/i, name: 'codex' },
  { re: /\bcursor\b/i, name: 'cursor' },
  { re: /\baider\b/i, name: 'aider' },
  { re: /\bcopilot\b|github-actions\[bot\]|dependabot\[bot\]/i, name: 'copilot' },
  { re: /\bantigravity\b/i, name: 'antigravity' },
  { re: /\bgemini\b/i, name: 'gemini' },
  { re: /\bdevin\b/i, name: 'devin' },
]

function detectKnownAgentName(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  for (const entry of KNOWN_AGENT_NAME_PATTERNS) {
    if (entry.re.test(trimmed)) return entry.name
  }
  return undefined
}

function normalizeAgentTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
}

/**
 * Parse Git commit trailing lines (`Generated-By`, `Agent-Task`, `Co-authored-by`)
 * to classify human vs AI Agent attribution without invoking additional Git subprocesses.
 */
export function parseCommitAttribution(body?: string, authorEmail?: string): GitCommitAttribution | undefined {
  const coAuthors: string[] = []
  let generatedBy = ''
  let taskRef = ''

  if (body) {
    const lines = body.split(/\r?\n/)
    // Inspect trailing non-empty paragraphs so multiline descriptions do not false-trigger trailers
    let endIdx = lines.length - 1
    while (endIdx >= 0 && !lines[endIdx]!.trim()) endIdx -= 1

    const trailerBlock: string[] = []
    for (let i = endIdx; i >= 0; i -= 1) {
      const trimmed = lines[i]!.trim()
      if (!trimmed) break
      const match = TRAILER_LINE_RE.exec(trimmed)
      const isUrlScheme = match && (match[1]!.toLowerCase() === 'http' || match[1]!.toLowerCase() === 'https')
      if (!match || isUrlScheme) {
        if (/^\s+/.test(lines[i]!)) continue
        break
      }
      trailerBlock.unshift(trimmed)
    }

    for (const line of trailerBlock) {
      const m = TRAILER_LINE_RE.exec(line)
      if (!m) continue
      const key = m[1]!.toLowerCase()
      const val = m[2]!.trim()
      if (!val) continue
      if (key === 'generated-by' || key === 'x-generated-by') {
        generatedBy = val
      } else if (key === 'agent-task' || key === 'x-agent-task') {
        taskRef = val.slice(0, 120)
      } else if (key === 'co-authored-by') {
        coAuthors.push(val)
      }
    }
  }

  const normalizedGen = normalizeAgentTag(generatedBy)
  if (normalizedGen && normalizedGen !== 'human') {
    return {
      kind: 'agent',
      agentName: normalizedGen,
      ...(taskRef ? { taskRef } : {}),
      ...(coAuthors.length > 0 ? { coAuthors } : {}),
    }
  }

  if (normalizedGen !== 'human') {
    for (const co of coAuthors) {
      const agent = detectKnownAgentName(co)
      if (agent) {
        return {
          kind: 'agent',
          agentName: agent,
          ...(taskRef ? { taskRef } : {}),
          coAuthors,
        }
      }
    }

    if (authorEmail) {
      const emailAgent = detectKnownAgentName(authorEmail)
      if (emailAgent) {
        return {
          kind: 'agent',
          agentName: emailAgent,
          ...(taskRef ? { taskRef } : {}),
          ...(coAuthors.length > 0 ? { coAuthors } : {}),
        }
      }
    }
  }

  if (coAuthors.length > 0 || taskRef) {
    return {
      kind: 'human',
      ...(taskRef ? { taskRef } : {}),
      ...(coAuthors.length > 0 ? { coAuthors } : {}),
    }
  }

  return undefined
}

/**
 * Append standardized `Generated-By` and optional `Agent-Task` Git trailers idempotently.
 */
export function appendCommitAttributionTrailers(description: string, options: { agentName: string; taskRef?: string }): string {
  const cleanDesc = (description || '').trimEnd()
  const cleanAgent = normalizeAgentTag(options.agentName)
  if (!cleanAgent) return cleanDesc

  const existing = parseCommitAttribution(cleanDesc)
  if (existing?.kind === 'agent' && existing.agentName) {
    return cleanDesc
  }

  const trailers = [`Generated-By: ${cleanAgent}`]
  const cleanTask = options.taskRef?.trim().slice(0, 120)
  if (cleanTask && !/^Agent-Task\s*:/im.test(cleanDesc)) {
    trailers.push(`Agent-Task: ${cleanTask}`)
  }

  if (!cleanDesc) return trailers.join('\n')
  const alreadyEndsWithTrailers = TRAILER_LINE_RE.test(cleanDesc.split(/\r?\n/).pop()?.trim() || '')
  return `${cleanDesc}${alreadyEndsWithTrailers ? '\n' : '\n\n'}${trailers.join('\n')}`
}
