import { parseSkillMarkdown } from './parser'
import type { SkillDescriptor } from './types'

export interface SkillMatchContext {
  recentUserPrompts?: string[]
  recentToolNames?: string[]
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

/**
 * Matches enabled skills against user input, prior turn prompts, and recently executed tools.
 */
export function matchSkillsForPrompt(prompt: string, skills: SkillDescriptor[], context?: SkillMatchContext): SkillDescriptor[] {
  const enabledSkills = skills.filter((s) => s.enabled)
  if (enabledSkills.length === 0) return []

  const searchTexts = [prompt, ...(context?.recentUserPrompts ?? [])].map((text) => text.trim().toLowerCase()).filter(Boolean)
  const recentTools = new Set((context?.recentToolNames ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))

  const matched: SkillDescriptor[] = []

  for (const s of enabledSkills) {
    const nameLower = s.name.toLowerCase()
    const descLower = s.description.toLowerCase()

    // 1. Direct skill name mention
    if (searchTexts.some((text) => text.includes(nameLower))) {
      matched.push(s)
      continue
    }

    // Resolve triggers from structured fields or SKILL.md frontmatter fallback
    const parsedMeta = !s.triggers && s.content ? parseSkillMarkdown(s.content) : null
    const triggers = s.triggers ?? parsedMeta?.triggers

    // 2. Post-tool activation (keeps domain advisory active on concise follow-up turns)
    if (triggers?.afterTools?.some((toolName) => recentTools.has(toolName.trim().toLowerCase()))) {
      matched.push(s)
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
      matched.push(s)
    }
  }

  return matched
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
