import { getToolSearchAliases } from '@/lib/agent/tool-aliases'
import { tokenizeForToolSearch } from '@/lib/agent/tool-bm25'

import { parseSkillMarkdown } from './parser'
import type { SkillDescriptor, SkillExecutionScope, SkillTriggerSpec } from './types'

export interface SkillMatchContext {
  recentUserPrompts?: string[]
  recentToolNames?: string[]
  workspaceScope?: SkillExecutionScope
  maxMatched?: number
}

export type SkillPromptInjectionMode = 'full' | 'compact'

/** Collect recent user prompts and executed tool names from chat history for contextual skill matching. */
export function extractSkillMatchContext(
  history: ReadonlyArray<{
    role: string
    content?: string
    name?: string
    tool_calls?: ReadonlyArray<{ function?: { name?: string } }>
    approvalCard?: { approval?: { tool?: string } }
  }>
): SkillMatchContext {
  const recentSlice = history.slice(-10)
  const recentUserPrompts: string[] = []
  const toolNameSet = new Set<string>()

  for (const msg of recentSlice) {
    if (msg.role === 'user' && msg.content?.trim()) {
      recentUserPrompts.push(msg.content.trim())
    }
    if (msg.role === 'tool' && msg.name) {
      toolNameSet.add(msg.name)
    }
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        if (tc.function?.name) toolNameSet.add(tc.function.name)
      }
    }
    if (msg.approvalCard?.approval?.tool) {
      toolNameSet.add(msg.approvalCard.approval.tool)
    }
  }

  return {
    recentUserPrompts,
    recentToolNames: Array.from(toolNameSet),
  }
}

function getLegacyFallbackKeywords(nameLower: string, descLower: string): string[] {
  const keywords: string[] = []
  if (nameLower.includes('review') || descLower.includes('review')) {
    keywords.push('审查', 'review', 'cr', '代码审查', 'pr', '合入')
  }
  if (nameLower.includes('conflict') || descLower.includes('conflict')) {
    keywords.push('冲突', 'conflict', 'rebase', 'merge base', '3-way')
  }
  if (nameLower.includes('commit') || descLower.includes('commit')) {
    keywords.push('提交', 'commit', 'message', '规范', 'conventional')
  }
  return keywords
}

function resolveEffectiveTriggers(skill: SkillDescriptor): SkillTriggerSpec | undefined {
  if (skill.triggers) return skill.triggers
  return skill.content ? parseSkillMarkdown(skill.content).triggers : undefined
}

function isSkillCompatibleWithScope(triggers: SkillTriggerSpec | undefined, workspaceScope?: SkillExecutionScope): boolean {
  const skillScope = triggers?.scope
  if (!skillScope || skillScope === 'global') return true
  if (!workspaceScope || workspaceScope === 'global') return true
  return skillScope === workspaceScope
}

function scoreSkillTokenOverlap(queryTokens: string[], skill: SkillDescriptor, triggers: SkillTriggerSpec | undefined): number {
  if (queryTokens.length === 0) return 0
  const toolAliasTerms = [...(triggers?.requiredTools ?? []), ...(triggers?.afterTools ?? [])].flatMap((toolName) => getToolSearchAliases(toolName))
  const corpusText = [
    skill.name,
    skill.description,
    ...(triggers?.keywords ?? []),
    ...toolAliasTerms,
    skill.compactHint || '',
    skill.content ? skill.content.slice(0, 1200) : '',
  ].join(' ')
  const docTokens = tokenizeForToolSearch(corpusText)
  if (docTokens.length === 0) return 0

  const tf = new Map<string, number>()
  for (const tok of docTokens) tf.set(tok, (tf.get(tok) || 0) + 1)

  const uniqueQuery = Array.from(new Set(queryTokens))
  let weightedHits = 0
  for (const q of uniqueQuery) {
    const count = tf.get(q) || 0
    if (count > 0) {
      // Longer tokens / CJK bigrams carry stronger semantic signal than single CJK chars.
      const weight = q.length >= 2 ? 1.5 : 0.4
      weightedHits += weight * Math.min(2, count)
    }
  }
  return weightedHits / Math.sqrt(uniqueQuery.length + 1)
}

/**
 * Collect explicit tool names declared by matched Skills (`requiredTools`, `afterTools`, and matching `mcp_*` tools).
 */
export function collectSkillDependentToolNames(matchedSkills: SkillDescriptor[], availableToolNames?: ReadonlySet<string>): string[] {
  const picked = new Set<string>()
  for (const skill of matchedSkills) {
    const triggers = resolveEffectiveTriggers(skill)
    for (const toolName of [...(triggers?.requiredTools ?? []), ...(triggers?.afterTools ?? [])]) {
      const clean = toolName.trim()
      if (!clean) continue
      if (!availableToolNames || availableToolNames.has(clean)) picked.add(clean)
    }
    for (const server of triggers?.mcpServers ?? []) {
      const cleanServer = server.trim().toLowerCase()
      if (!cleanServer) continue
      const singlePrefix = cleanServer.startsWith('mcp_') ? cleanServer : `mcp_${cleanServer}_`
      const doublePrefix = cleanServer.startsWith('mcp__') ? cleanServer : `mcp__${cleanServer}__`
      if (availableToolNames) {
        for (const name of availableToolNames) {
          const lower = name.toLowerCase()
          if (lower.startsWith(doublePrefix) || lower.startsWith(singlePrefix)) {
            picked.add(name)
          }
        }
      } else {
        picked.add(`mcpServer:${cleanServer}`)
      }
    }
  }
  return Array.from(picked)
}

/**
 * Matches enabled skills against workspace scope, user input, prior turn prompts, recent tools,
 * and multilingual token/BM25 similarity fallback (independent of rigid keyword phrasing).
 */
export function matchSkillsForPrompt(prompt: string, skills: SkillDescriptor[], context?: SkillMatchContext): SkillDescriptor[] {
  const enabledSkills = skills.filter((s) => s.enabled)
  if (enabledSkills.length === 0) return []

  const searchTexts = [prompt, ...(context?.recentUserPrompts ?? [])].map((text) => text.trim().toLowerCase()).filter(Boolean)
  const recentTools = new Set((context?.recentToolNames ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))
  const queryTokens = tokenizeForToolSearch(prompt || searchTexts[0] || '')
  const maxMatched = context?.maxMatched && context.maxMatched > 0 ? context.maxMatched : 4

  const scored: Array<{ skill: SkillDescriptor; score: number }> = []

  for (const s of enabledSkills) {
    const triggers = resolveEffectiveTriggers(s)
    if (!isSkillCompatibleWithScope(triggers, context?.workspaceScope)) {
      continue
    }

    const nameLower = s.name.toLowerCase()
    const descLower = s.description.toLowerCase()

    // 1. Direct skill name mention
    if (searchTexts.some((text) => text.includes(nameLower))) {
      scored.push({ skill: s, score: 100 })
      continue
    }

    // 2. Post-tool activation (keeps domain advisory active on concise follow-up turns)
    if (triggers?.afterTools?.some((toolName) => recentTools.has(toolName.trim().toLowerCase()))) {
      scored.push({ skill: s, score: 80 })
      continue
    }

    // 3. Declared trigger keywords or legacy keyword heuristics
    const keywords = triggers?.keywords?.length ? triggers.keywords : getLegacyFallbackKeywords(nameLower, descLower)
    if (
      keywords.some((kw) => {
        const kwLower = kw.trim().toLowerCase()
        return Boolean(kwLower) && searchTexts.some((text) => text.includes(kwLower))
      })
    ) {
      scored.push({ skill: s, score: 60 })
      continue
    }

    // 4. Multilingual token/semantic similarity fallback so paraphrased prompts still recall SOP Skills
    const semanticScore = scoreSkillTokenOverlap(queryTokens, s, triggers)
    const scopeBonus = triggers?.scope && context?.workspaceScope && triggers.scope === context.workspaceScope ? 0.4 : 0
    if (semanticScore + scopeBonus >= 1.8) {
      scored.push({ skill: s, score: semanticScore + scopeBonus })
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxMatched)
    .map((entry) => entry.skill)
}

/**
 * Matches enabled skills bound to an inline Agent writing/editing action (e.g. `branch_naming`, `commit_message`, `review_comment`).
 */
export function matchSkillsForAction(action: string, skills: SkillDescriptor[]): SkillDescriptor[] {
  const target = action.trim().toLowerCase()
  if (!target) return []

  return skills.filter((skill) => {
    if (!skill.enabled) return false
    const actions = skill.triggers?.actions ?? (skill.content ? parseSkillMarkdown(skill.content).triggers?.actions : undefined)
    if (!actions || actions.length === 0) return false
    return actions.some((entry) => entry.trim().toLowerCase() === target)
  })
}

/**
 * Builds instructions prompt injected into agent's system message.
 * Uses compact summaries for low-budget browser models and full Markdown for standard/large models.
 */
export function buildSkillsSystemPrompt(matchedSkills: SkillDescriptor[], mode: SkillPromptInjectionMode = 'full'): string {
  if (matchedSkills.length === 0) return ''

  if (mode === 'compact') {
    const lines: string[] = []
    let total = 0
    for (const s of matchedSkills) {
      const hint = (s.compactHint || (s.content ? parseSkillMarkdown(s.content).compactHint : '') || s.description).trim().slice(0, 180)
      if (!hint) continue
      const entry = `- ${s.name}: ${hint}`
      if (lines.length > 0 && total + entry.length > 600) break
      lines.push(entry)
      total += entry.length
    }
    if (lines.length === 0) return ''
    return `\n\n[Active Agent Skills (Compact)]\n${lines.join('\n')}`
  }

  const sections = matchedSkills.map((s) => `### Skill: ${s.name}\n${s.content.trim()}`)

  return `\n\n[Active Agent Skills]\nYou must adhere to the following professional workflows and standards provided by active skills:\n\n${sections.join('\n\n')}\n`
}
