import { tokenizeForToolSearch } from '@/lib/agent/tool-bm25'
import { isToolEmbeddingEnabled, isToolEmbeddingMarkedReady } from '@/lib/agent/tool-embedding-cache'
import { embedTextsInWorker } from '@/lib/agent/tool-embedding-client'
import { cosineDotNormalized } from '@/lib/agent/tool-retrieval'
import { parseSkillMarkdown } from '@/lib/skills/parser'
import { listSkills, saveSkill } from '@/lib/skills/storage'
import type { AwarenessEventKind, SkillDescriptor } from '@/lib/skills/types'
import { findWorkdeskTaskForSkill, taskToAwarenessConfig, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import type { DeltaSkeletonL0 } from '@/lib/workdesk/delta-types'

const DEFAULT_TOP_K = 4
const DEFAULT_MAX_CHARS = 1500
const PER_RULE_CHAR_CAP = 360

export interface AwarenessRecallContext {
  repoAlias?: string
  repoKey?: string
  branches?: string[]
  events?: AwarenessEventKind[]
  skeleton?: DeltaSkeletonL0
  queryText?: string
  topK?: number
  maxChars?: number
}

export interface AwarenessRecallResult {
  alwaysIncluded: SkillDescriptor[]
  retrieved: SkillDescriptor[]
  promptLines: string[]
  matchedSkillIds: string[]
  usedEmbedding: boolean
}

function matchesWildcardOrSubstr(value: string, patterns: string[]): boolean {
  const lowerVal = value.trim().toLowerCase()
  return patterns.some((raw) => {
    const pattern = raw.trim().toLowerCase()
    if (!pattern) return false
    if (pattern === '*') return true
    if (pattern.endsWith('*')) {
      return lowerVal.startsWith(pattern.slice(0, -1))
    }
    return lowerVal === pattern || lowerVal.includes(pattern)
  })
}

export function matchesAwarenessScope(skill: SkillDescriptor, ctx: AwarenessRecallContext): boolean {
  const scope = skill.awareness?.scope
  if (!scope) return true

  const repoPatterns = (scope.repos || []).map((r) => r.trim()).filter(Boolean)
  if (repoPatterns.length > 0 && !repoPatterns.includes('*')) {
    const candidates = [ctx.repoAlias, ctx.repoKey].filter((v): v is string => Boolean(v && v.trim()))
    if (candidates.length === 0 || !candidates.some((c) => matchesWildcardOrSubstr(c, repoPatterns))) {
      return false
    }
  }

  const branchPatterns = (scope.branches || []).map((b) => b.trim()).filter(Boolean)
  if (branchPatterns.length > 0 && !branchPatterns.includes('*')) {
    const activeBranches = ctx.branches || ctx.skeleton?.groups.map((g) => g.branch) || []
    if (activeBranches.length === 0 || !activeBranches.some((b) => matchesWildcardOrSubstr(b, branchPatterns))) {
      return false
    }
  }

  if (scope.events && scope.events.length > 0) {
    const activeEvents = ctx.events || []
    if (activeEvents.length === 0 || !activeEvents.some((ev) => scope.events!.includes(ev))) {
      return false
    }
  }

  return true
}

function inferEventsFromSkeleton(skeleton?: DeltaSkeletonL0): AwarenessEventKind[] {
  const events: AwarenessEventKind[] = ['revisit']
  if (!skeleton) return events
  if (skeleton.anomalies.length > 0) events.push('rewrite')
  if (skeleton.workdeskHeadlines.some((h) => h.kind === 'sync')) events.push('sync')
  return events
}

function buildSkeletonQueryText(skeleton?: DeltaSkeletonL0, explicitQuery?: string): string {
  const parts: string[] = []
  if (explicitQuery?.trim()) parts.push(explicitQuery.trim())
  if (!skeleton) return parts.join(' ')
  parts.push(skeleton.repoAlias)
  for (const a of skeleton.anomalies) {
    parts.push(`${a.branch} ${a.kind} ${a.summary}`)
  }
  for (const g of skeleton.groups.slice(0, 10)) {
    parts.push(`${g.branch} ${g.topModules.join(' ')} ${g.riskFlags.join(' ')} ${g.sampleSubject}`)
  }
  for (const h of skeleton.workdeskHeadlines.slice(0, 8)) {
    parts.push(`${h.severity} ${h.kind} ${h.headline}`)
  }
  return parts.join(' ').trim()
}

function buildSkillRetrievalText(skill: SkillDescriptor): string {
  const keywords = skill.triggers?.keywords?.join(' ') || ''
  return [skill.name, skill.description, keywords, skill.compactHint || '', skill.content.slice(0, 500)].filter(Boolean).join('\n')
}

function computeBm25Scores(query: string, docs: Array<{ id: string; text: string }>): Map<string, number> {
  const scores = new Map<string, number>()
  if (docs.length === 0) return scores
  const queryTokens = Array.from(new Set(tokenizeForToolSearch(query)))
  if (queryTokens.length === 0) return scores

  const parsedDocs = docs.map((d) => {
    const tokens = tokenizeForToolSearch(d.text)
    const tf = new Map<string, number>()
    for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1)
    return { id: d.id, length: tokens.length, tf }
  })

  const avgdl = parsedDocs.reduce((acc, d) => acc + d.length, 0) / Math.max(1, parsedDocs.length)
  const k1 = 1.5
  const b = 0.75
  const n = parsedDocs.length

  let maxScore = 0
  for (const doc of parsedDocs) {
    let score = 0
    for (const qTok of queryTokens) {
      let df = 0
      for (const candidate of parsedDocs) {
        if ((candidate.tf.get(qTok) || 0) > 0) df += 1
      }
      if (df === 0) continue
      const tf = doc.tf.get(qTok) || 0
      if (tf === 0) continue
      const idf = Math.log((n - df + 0.5) / (df + 0.5) + 1)
      const denom = tf + k1 * (1 - b + (b * doc.length) / Math.max(1, avgdl))
      score += idf * ((tf * (k1 + 1)) / denom)
    }
    scores.set(doc.id, score)
    if (score > maxScore) maxScore = score
  }

  if (maxScore > 0) {
    for (const [id, score] of scores.entries()) {
      scores.set(id, score / maxScore)
    }
  }
  return scores
}

function formatAwarenessRuleLine(skill: SkillDescriptor): string {
  const body = skill.compactHint?.trim() || (skill.content ? parseSkillMarkdown(skill.content).body.trim() : '') || skill.description.trim()
  const compactBody = body.replace(/\s+/g, ' ').slice(0, PER_RULE_CHAR_CAP)
  return `[${skill.name}] ${compactBody}`
}

/**
 * Overlays Workdesk task configuration (lane, trigger timing events, scope filters, and active toggle)
 * onto installed Skills so trigger and scope config is governed solely from `/settings/workdesk`.
 */
export function mergeSkillsWithWorkdeskTasks(skills: SkillDescriptor[], tasks: WorkdeskAgentTask[]): SkillDescriptor[] {
  return skills.map((skill) => {
    const task = findWorkdeskTaskForSkill(skill, tasks)
    if (!task) {
      if (skill.awarenessEnabled === false && skill.awareness) {
        const { awareness: _removed, ...rest } = skill
        return rest
      }
      return skill
    }
    if (!task.enabled || skill.awarenessEnabled === false) {
      const { awareness: _removed, ...rest } = skill
      return rest
    }
    return {
      ...skill,
      awareness: taskToAwarenessConfig(task),
    }
  })
}

export interface AwarenessRecallDeps {
  embedTexts?: (texts: string[]) => Promise<number[][] | null>
}

/**
 * Progressive-disclosure awareness rule selector:
 * 1) Filters enabled skills by repo/branch/event scope
 * 2) Passes `alwaysInclude` rules unconditionally
 * 3) Ranks remaining scoped rules against the L0 skeleton via BM25 + optional Granite 97M Embedding
 * 4) Applies strict Top-K and character budget limits
 */
export async function selectAwarenessRulesForDelta(skills: SkillDescriptor[], ctx: AwarenessRecallContext, deps?: AwarenessRecallDeps): Promise<AwarenessRecallResult> {
  const effectiveCtx: AwarenessRecallContext = {
    ...ctx,
    repoAlias: ctx.repoAlias || ctx.skeleton?.repoAlias,
    repoKey: ctx.repoKey || ctx.skeleton?.repoKey,
    events: ctx.events || inferEventsFromSkeleton(ctx.skeleton),
  }

  const scoped = skills.filter((s) => s.enabled && s.awarenessEnabled !== false && matchesAwarenessScope(s, effectiveCtx))
  if (scoped.length === 0) {
    return { alwaysIncluded: [], retrieved: [], promptLines: [], matchedSkillIds: [], usedEmbedding: false }
  }

  const alwaysIncluded = scoped.filter((s) => s.awareness?.alwaysInclude).sort((a, b) => (b.awareness?.priority ?? 0) - (a.awareness?.priority ?? 0))

  const candidates = scoped.filter((s) => !s.awareness?.alwaysInclude)
  const topK = Math.max(0, ctx.topK ?? DEFAULT_TOP_K)
  const maxChars = Math.max(200, ctx.maxChars ?? DEFAULT_MAX_CHARS)

  let retrieved: SkillDescriptor[] = []
  let usedEmbedding = false

  if (candidates.length > 0 && topK > 0) {
    const queryText = buildSkeletonQueryText(ctx.skeleton, ctx.queryText)
    const docs = candidates.map((s) => ({ id: s.id, text: buildSkillRetrievalText(s) }))
    const bm25Scores = queryText ? computeBm25Scores(queryText, docs) : new Map<string, number>()

    const embedMap = new Map<string, number>()
    const embedFn = deps?.embedTexts || (typeof window !== 'undefined' && isToolEmbeddingEnabled() && isToolEmbeddingMarkedReady() ? embedTextsInWorker : undefined)

    if (queryText && embedFn) {
      try {
        const vectors = await embedFn([queryText, ...docs.map((d) => d.text)])
        if (vectors && vectors.length === docs.length + 1) {
          usedEmbedding = true
          const queryVec = vectors[0]
          for (let i = 0; i < docs.length; i += 1) {
            const sim = cosineDotNormalized(queryVec, vectors[i + 1] || [])
            embedMap.set(docs[i].id, Math.max(0, sim))
          }
        }
      } catch {
        usedEmbedding = false
      }
    }

    const ranked = candidates
      .map((s) => {
        const bm25 = bm25Scores.get(s.id) ?? 0
        const emb = embedMap.get(s.id) ?? 0
        const priorityBoost = Math.min(0.25, Math.max(0, (s.awareness?.priority ?? 0) * 0.02))
        const feedbackPenalty = s.stats?.feedback === 'ineffective' ? -0.3 : 0
        const score = (usedEmbedding ? emb * 0.65 + bm25 * 0.35 : bm25) + priorityBoost + feedbackPenalty
        return { skill: s, score }
      })
      .sort((a, b) => b.score - a.score || (b.skill.awareness?.priority ?? 0) - (a.skill.awareness?.priority ?? 0))

    retrieved = ranked.slice(0, topK).map((r) => r.skill)
  }

  const ordered = [...alwaysIncluded, ...retrieved]
  const promptLines: string[] = []
  const matchedSkillIds: string[] = []
  let usedChars = 0

  for (const skill of ordered) {
    const line = formatAwarenessRuleLine(skill)
    if (promptLines.length > 0 && usedChars + line.length > maxChars) break
    promptLines.push(line)
    matchedSkillIds.push(skill.id)
    usedChars += line.length
  }

  return {
    alwaysIncluded,
    retrieved,
    promptLines,
    matchedSkillIds,
    usedEmbedding,
  }
}

export async function recordSkillAwarenessOutcome(skillId: string, outcome: { hit?: boolean; feedback?: 'effective' | 'ineffective' | null }): Promise<SkillDescriptor | null> {
  const skills = await listSkills()
  const target = skills.find((s) => s.id === skillId)
  if (!target) return null
  const prev = target.stats || { invocationCount: 0, hitCount: 0 }
  const updated: SkillDescriptor = {
    ...target,
    stats: {
      invocationCount: prev.invocationCount + 1,
      hitCount: prev.hitCount + (outcome.hit ? 1 : 0),
      lastInvokedAt: Date.now(),
      ...(outcome.feedback !== undefined ? { feedback: outcome.feedback } : prev.feedback !== undefined ? { feedback: prev.feedback } : {}),
    },
    updatedAt: Date.now(),
  }
  await saveSkill(updated)
  return updated
}
