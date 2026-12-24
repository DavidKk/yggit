import { stripPseudoCardMarkers } from './agent-reply-fallback'
import { summarizeStructuredToolCall } from './approval-summary'
import { APPROVAL_COPY, resolveApprovalCopyLocale } from './approval-summary-copy'
import { stripToolCodeBlocks } from './fallback-tool-parser'
import type { AgentEpisodeMessageExcerpt, AgentEpisodeOutcome, AgentEpisodeRecord } from './memory-types'
import { RedactionEngine } from './redact/engine'
import { DEFAULT_REDACTION_OPTIONS } from './redact/types'

const FILE_PATH_RE = /(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,10}/g
const BRANCH_MENTION_RE = /(?:feature|fix|hotfix|release|bugfix|chore|merge)\/[A-Za-z0-9._-]+/gi
const PLATFORM_SECRET_TOKEN_RE = /\b(gh[pousr]_[A-Za-z0-9_]{12,}|glpat-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{12,})\b/g
const THINK_TAG_BLOCK_RE = /<think(?::[^>]*)?>[\s\S]*?(?:<\/think>|(?=\n\n|$))/gi

/**
 * Redacts credentials, tokens, emails, PII, and internal `<think>` blocks before writing text into cross-scope episode/pattern memory.
 */
export function sanitizeMemoryText(text: string): string {
  if (!text) return ''
  const withoutThink = text.replace(THINK_TAG_BLOCK_RE, '').trim()
  const stripped = stripToolCodeBlocks(withoutThink)
  if (!stripped) return ''
  const engine = new RedactionEngine(DEFAULT_REDACTION_OPTIONS)
  const masked = engine.mask(stripped).sanitizedText
  return masked.replace(PLATFORM_SECRET_TOKEN_RE, '[REDACTED_SECRET]')
}

/** Derive a concise human-readable repository/page scope label from projectKey or repo string. */
export function resolveEpisodeScopeLabel(projectKey: string, repo?: string): string {
  const cleanRepo = (repo || '').trim().replace(/\.git$/i, '')
  if (cleanRepo) {
    const parts = cleanRepo.split(/[\\/]/).filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  if (!projectKey || projectKey === 'local:global' || projectKey === 'edge:global') {
    return 'Workdesk'
  }
  const cleanKey = projectKey.replace(/^(local|edge):(remote:|path:)?/, '').replace(/\.git$/i, '')
  const segments = cleanKey.split(/[\\/]/).filter(Boolean)
  return segments[segments.length - 1] || 'Workspace'
}

export interface DeterministicDistillInput {
  episodeId?: string
  projectKey: string
  repo?: string
  branch?: string
  sessionId: string
  runId?: string
  userPrompt: string
  assistantReply: string
  outcome: AgentEpisodeOutcome
  toolExecutions?: Array<{ name: string; args?: Record<string, unknown>; ok: boolean }>
  locale?: string
  updatedAt?: number
}

function summarizeReadableToolAction(name: string, args: Record<string, unknown> = {}, locale?: string): string {
  const structured = summarizeStructuredToolCall(name, args)
  if (structured?.summary) return structured.summary
  const c = APPROVAL_COPY[resolveApprovalCopyLocale(locale)]
  if (name === 'list_recent_episodes' || name === 'inspect_episode') {
    return c.readonlyInspect
  }
  return name.replace(/^yggit_/, '').replace(/_/g, ' ')
}

function extractTouchedFiles(prompt: string, reply: string, toolExecutions: DeterministicDistillInput['toolExecutions'] = []): string[] {
  const found = new Set<string>()
  const collectFromText = (txt: string) => {
    for (const match of txt.match(FILE_PATH_RE) ?? []) {
      if (match.length <= 120 && !match.startsWith('http://') && !match.startsWith('https://')) {
        found.add(match)
      }
      if (found.size >= 12) return
    }
  }
  for (const exec of toolExecutions) {
    if (!exec.args) continue
    for (const key of ['filePath', 'path']) {
      const val = exec.args[key]
      if (typeof val === 'string' && val.trim()) found.add(val.trim().slice(0, 120))
    }
    if (Array.isArray(exec.args.files)) {
      for (const f of exec.args.files) {
        if (typeof f === 'string' && f.trim()) found.add(f.trim().slice(0, 120))
      }
    }
  }
  collectFromText(reply)
  collectFromText(prompt)
  return [...found].slice(0, 10)
}

function extractTags(prompt: string, reply: string, toolExecutions: DeterministicDistillInput['toolExecutions'] = [], branch?: string): string[] {
  const tags = new Set<string>()
  const combined = `${prompt}\n${reply}`
  if (branch) tags.add(branch.slice(0, 48))
  for (const m of combined.match(BRANCH_MENTION_RE) ?? []) {
    tags.add(m.slice(0, 48))
    if (tags.size >= 4) break
  }
  if (/sync-default-branches|sync_branch|同步/i.test(combined)) tags.add('branch-sync')
  if (/stash|暂存/i.test(combined)) tags.add('stash')
  if (/worktree|工作区/i.test(combined)) tags.add('worktree')
  if (/rollback|revert|回滚/i.test(combined)) tags.add('rollback')
  if (/workdesk|工作台/i.test(combined)) tags.add('workdesk')
  if (/conflict|冲突/i.test(combined)) tags.add('conflict')
  for (const exec of toolExecutions) {
    if (exec.name.includes('branch')) tags.add('branch')
    if (exec.name.includes('mr_')) tags.add('merge-request')
  }
  return [...tags].slice(0, 8)
}

/**
 * Deterministically extracts a compact, secret-scrubbed L0/L1 episode record at zero LLM token cost.
 */
export function extractDeterministicEpisodeSummary(input: DeterministicDistillInput): AgentEpisodeRecord {
  const updatedAt = input.updatedAt ?? Date.now()
  const scopeLabel = resolveEpisodeScopeLabel(input.projectKey, input.repo)
  const cleanPrompt = sanitizeMemoryText(input.userPrompt).replace(/\s+/g, ' ').trim()
  const cleanReply = sanitizeMemoryText(stripPseudoCardMarkers(stripToolCodeBlocks(input.assistantReply)))
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/\s+/g, ' ')
    .trim()

  const rawTitle = cleanPrompt.slice(0, 60) || `${scopeLabel} discussion`
  const title = rawTitle.length >= 60 ? `${rawTitle.slice(0, 57)}...` : rawTitle

  const touchedFiles = extractTouchedFiles(input.userPrompt, input.assistantReply, input.toolExecutions).map((f) => sanitizeMemoryText(f))
  const toolsUsed = Array.from(new Set((input.toolExecutions ?? []).filter((e) => e.ok).map((e) => summarizeReadableToolAction(e.name, e.args, input.locale)))).slice(0, 6)
  const tags = extractTags(cleanPrompt, cleanReply, input.toolExecutions, input.branch)

  const goalLine = cleanPrompt ? `Goal: ${cleanPrompt.slice(0, 140)}` : ''
  const outcomeLine = cleanReply ? `Result: ${cleanReply.slice(0, 210)}` : ''
  const filesLine = touchedFiles.length > 0 ? `Files: ${touchedFiles.slice(0, 5).join(', ')}` : ''
  const toolsLine = toolsUsed.length > 0 ? `Actions: ${toolsUsed.slice(0, 3).join('; ')}` : ''
  const summaryL1 = [goalLine, outcomeLine, filesLine, toolsLine].filter(Boolean).join('\n').slice(0, 480)

  const excerpts: AgentEpisodeMessageExcerpt[] = []
  if (cleanPrompt) excerpts.push({ role: 'user', content: cleanPrompt.slice(0, 360), createdAt: updatedAt })
  if (cleanReply) excerpts.push({ role: 'assistant', content: cleanReply.slice(0, 540), createdAt: updatedAt })

  const episodeId = input.episodeId || `ep_${updatedAt.toString(36)}_${Math.random().toString(36).slice(2, 7)}`

  return {
    episodeId,
    projectKey: input.projectKey,
    scopeLabel,
    ...(input.repo ? { repoPath: input.repo } : {}),
    ...(input.branch ? { branch: input.branch } : {}),
    sessionId: input.sessionId,
    ...(input.runId ? { runId: input.runId } : {}),
    title,
    summaryL1,
    touchedFiles,
    toolsUsed,
    tags,
    outcome: input.outcome,
    excerpts,
    updatedAt,
  }
}
