import type { AgentModelProfile } from '@/lib/agent/model-profiles'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import { isConfigUsableForPromptAssist, stripOuterPromptFence } from '@/lib/agent/prompt-assist'
import { createRedactionSession, RedactionEngine } from '@/lib/agent/redact/engine'
import type { RedactionOptions } from '@/lib/agent/redact/types'
import { recordAgentTrace } from '@/lib/agent/trace-logger'
import { AGENT_PRESETS } from '@/lib/agent/types'
import { createTraceId } from '@/lib/logger'
import type { BusinessCapabilityGroup, CapabilitySyncModelTier } from '@/lib/workdesk/capability-map-store'
import { buildEnrichedGroupBriefingInputs, buildSecondPassEditorialPrompt, sanitizeHollowAiSummary } from '@/lib/workdesk/capability-summary-refiner'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'
import { getCachedRepoDescription, readRepoBriefsMap, upsertRepoBriefs } from '@/lib/workdesk/repo-brief-store'

export type CapabilityModelGateStatus = 'unavailable' | 'ready'

export interface CapabilityModelCandidate {
  profileId: string
  profileName: string
  provider: string
  model: string
  tier: CapabilitySyncModelTier
  profile: AgentModelProfile
}

export interface CapabilityModelGateEvaluation {
  status: CapabilityModelGateStatus
  candidates: CapabilityModelCandidate[]
  recommendedProfileId?: string
}

const LOOPBACK_URL_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i
const LITE_MODEL_HINT_RE = /\b(?:mini|nano|flash|haiku|lite|0\.8b|1\.5b|3b|7b|8b|small)\b/i

/**
 * Classify a configured `AgentModelProfile` into `'local_free'` (device-local compute, zero API/subscription fee)
 * vs `'cloud_metered'` (cloud API or CLI subscription quota) vs `null` (not usable / missing credentials).
 */
export function classifyModelProfileTier(
  profile: AgentModelProfile | null | undefined,
  options?: {
    browserAiAvailable?: boolean
  }
): CapabilitySyncModelTier | null {
  if (!profile || profile.enabled === false) return null
  const { config } = profile
  if (!config || !config.model?.trim()) return null

  if (config.provider === 'browser-ai') {
    if (options?.browserAiAvailable === false) return null
    return 'local_free'
  }
  if (config.provider === 'browser-local') {
    return 'local_free'
  }

  const preset = AGENT_PRESETS[config.provider]
  if (preset?.isLocal || (config.baseUrl && LOOPBACK_URL_RE.test(config.baseUrl.trim()))) {
    return 'local_free'
  }

  if (!isConfigUsableForPromptAssist(config)) {
    return null
  }
  return 'cloud_metered'
}

/**
 * Evaluate all configured model profiles for the L1 Business Capability gate.
 * Prioritizes `local_free` or lightweight (`flash` / `mini` / `haiku`) profiles as the default recommendation.
 */
export function evaluateCapabilityModelGate(
  profiles: readonly AgentModelProfile[],
  activeProfileId?: string,
  options?: { browserAiAvailable?: boolean }
): CapabilityModelGateEvaluation {
  const candidates: CapabilityModelCandidate[] = []

  for (const profile of profiles) {
    const tier = classifyModelProfileTier(profile, options)
    if (!tier) continue
    candidates.push({
      profileId: profile.id,
      profileName: profile.name || profile.config.model,
      provider: profile.config.provider,
      model: profile.config.model,
      tier,
      profile,
    })
  }

  if (candidates.length === 0) {
    return { status: 'unavailable', candidates: [] }
  }

  const localCandidate = candidates.find((c) => c.tier === 'local_free')
  const liteCloudCandidate = candidates.find((c) => LITE_MODEL_HINT_RE.test(c.model))
  const activeCandidate = activeProfileId ? candidates.find((c) => c.profileId === activeProfileId) : undefined
  const recommended = localCandidate || liteCloudCandidate || activeCandidate || candidates[0]!

  return {
    status: 'ready',
    candidates,
    recommendedProfileId: recommended.profileId,
  }
}

export interface ClosedSetCandidateItem {
  idx: number
  moduleId: string
  repoKey: string
  repo: string
  repoDesc?: string
  module: string
  commitMessages: string[]
  files: string[]
  tags: string[]
}

export function buildClosedSetCandidates(modules: readonly PerceivedRepoModule[]): ClosedSetCandidateItem[] {
  const briefsMap = readRepoBriefsMap()
  const concreteFirst = [...modules].sort((a, b) => {
    const aGeneric = a.moduleKey === 'root' || a.moduleKey === 'app-shell' ? 1 : 0
    const bGeneric = b.moduleKey === 'root' || b.moduleKey === 'app-shell' ? 1 : 0
    if (aGeneric !== bGeneric) return aGeneric - bGeneric
    return b.totalFilesCount - a.totalFilesCount
  })
  return concreteFirst.slice(0, 32).map((mod, index) => {
    const repoDesc = mod.repoDescription || getCachedRepoDescription(mod.repoKey, briefsMap)
    return {
      idx: index + 1,
      moduleId: mod.id,
      repoKey: mod.repoKey,
      repo: mod.repoName,
      ...(repoDesc ? { repoDesc } : {}),
      module: mod.moduleKey,
      commitMessages: (mod.recentSubjects || []).slice(0, 5),
      files: mod.sampleFiles.slice(0, 3).map((sf) => sf.path),
      tags: [...mod.artifactTags, ...(mod.overlappingFiles.length > 0 ? ['overlap'] : [])],
    }
  })
}

export function buildClosedSetCapabilityPrompt(params: {
  locale: string
  candidates: readonly ClosedSetCandidateItem[]
  existingGroups?: ReadonlyArray<Pick<BusinessCapabilityGroup, 'id' | 'name'>>
}): { systemPrompt: string; userPrompt: string } {
  const { locale, candidates, existingGroups = [] } = params
  const langInstruction = locale.startsWith('zh-TW')
    ? 'Write `name` (4-10 chars), `domainDesc` (1 concise phrase), `changeSummary` (1-2 concise bullet lines starting with `- `), and `highlights` (2-3 short tags) in Traditional Chinese.'
    : locale.startsWith('zh')
      ? 'Write `name` (4-10 chars), `domainDesc` (1 concise phrase), `changeSummary` (1-2 concise bullet lines starting with `- `), and `highlights` (2-3 short tags) in Simplified Chinese.'
      : 'Write `name` (2-5 words), `domainDesc` (1 concise phrase), `changeSummary` (1-2 concise bullet lines starting with `- `), and `highlights` (2-3 short tags) in English.'

  const systemPrompt = [
    'You summarize repository modules into clear business capabilities and commit-driven change summaries.',
    langInstruction,
    'Rules:',
    '1. NEVER use raw folder or file names (like `sk`, `src`, `common`, `hooks`, `root`) as `name`. Always write a clear human-readable capability title.',
    '2. Group modules ONLY when they genuinely belong to the same business domain (at most 6 closely related modules per group). NEVER dump unrelated repositories into one giant catch-all group.',
    '3. Treat `commitMessages` as the PRIMARY source of truth for `changeSummary` and `domainDesc`: distill WHAT business feature, bugfix, or improvement was delivered according to the commit messages. Use `files` only for structural disambiguation — NEVER mechanically parrot raw filenames (e.g. avoid "updated foo.ts, bar.ts") when `commitMessages` are present.',
    '4. Keep `domainDesc` and `changeSummary` concise and plain-spoken (under 40 Chinese chars or 20 English words per bullet).',
    '5. For any repository missing `repoDesc`, also include a 1-sentence positioning brief in `repoBriefs:[{"repo":"...","desc":"..."}]` so it can be cached per repository.',
    '6. Output STRICT JSON ONLY: {"repoBriefs":[{"repo":"...","desc":"..."}],"groups":[{"id":"optional_id","name":"Semantic Name","domainDesc":"...","changeSummary":"- ...","highlights":["tag1","tag2"],"memberIdx":[1,2]}]}.',
  ].join('\n')

  const payload = {
    ...(existingGroups.length > 0 ? { existingCapabilities: existingGroups.map((g) => ({ id: g.id, name: g.name })) } : {}),
    candidates: candidates.map((c) => ({
      idx: c.idx,
      repo: c.repo,
      ...(c.repoDesc ? { repoDesc: c.repoDesc } : {}),
      module: c.module,
      ...(c.commitMessages.length > 0 ? { commitMessages: c.commitMessages } : {}),
      ...(c.files.length > 0 ? { files: c.files } : {}),
      ...(c.tags.length > 0 ? { tags: c.tags } : {}),
    })),
  }

  return {
    systemPrompt,
    userPrompt: JSON.stringify(payload),
  }
}

export interface ParsedCapabilityGroupProposal {
  id?: string
  name: string
  domainDesc?: string
  changeSummary?: string
  highlights?: string[]
  moduleIds: string[]
}

/**
 * Parse and deterministically bind closed-set integer `memberIdx` proposals back to `${repoKey}::${moduleKey}` IDs.
 * Out-of-bounds, duplicate, or omitted indices safely fall back to standalone groups so zero modules are ever lost or hallucinated.
 */
export function parseClosedSetCapabilityResponse(rawText: string, candidates: readonly ClosedSetCandidateItem[]): ParsedCapabilityGroupProposal[] {
  const cleaned = stripOuterPromptFence(rawText)
  const firstBrace = cleaned.indexOf('{')
  const lastBrace = cleaned.lastIndexOf('}')
  const jsonSlice = firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned

  const byIdx = new Map(candidates.map((c) => [c.idx, c]))
  const assignedIdx = new Set<number>()
  const proposals: ParsedCapabilityGroupProposal[] = []

  const parsed = JSON.parse(jsonSlice) as { groups?: unknown; repoBriefs?: unknown }
  const rawGroups = Array.isArray(parsed?.groups) ? parsed.groups : Array.isArray(parsed) ? parsed : []

  // Persist any newly inferred per-repository 1-sentence descriptions into `yggit.workdesk.repo_briefs.v1`
  if (Array.isArray(parsed?.repoBriefs) && parsed.repoBriefs.length > 0) {
    const repoKeyByName = new Map<string, { repoKey: string; repoName: string }>()
    for (const c of candidates) {
      if (!repoKeyByName.has(c.repo.toLowerCase())) {
        repoKeyByName.set(c.repo.toLowerCase(), { repoKey: c.repoKey, repoName: c.repo })
      }
    }
    const briefItems: Array<{ repoKey: string; repoName: string; description: string; source: 'ai' }> = []
    for (const rb of parsed.repoBriefs) {
      if (!rb || typeof rb !== 'object') continue
      const rRec = rb as Record<string, unknown>
      const rName = typeof rRec.repo === 'string' ? rRec.repo.trim() : ''
      const rDesc = typeof rRec.desc === 'string' ? rRec.desc.trim() : ''
      const matchedRepo = rName ? repoKeyByName.get(rName.toLowerCase()) : undefined
      if (matchedRepo && rDesc) {
        briefItems.push({ repoKey: matchedRepo.repoKey, repoName: matchedRepo.repoName, description: rDesc, source: 'ai' })
      }
    }
    if (briefItems.length > 0) {
      upsertRepoBriefs(briefItems)
    }
  }

  for (const item of rawGroups) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    const rawIdxList = Array.isArray(rec.memberIdx) ? rec.memberIdx : Array.isArray(rec.ids) ? rec.ids : []
    if (!name || rawIdxList.length === 0) continue

    const moduleIds: string[] = []
    for (const rawNum of rawIdxList) {
      if (moduleIds.length >= 8) break
      const idx = typeof rawNum === 'number' ? Math.trunc(rawNum) : Number(rawNum)
      if (!Number.isInteger(idx) || assignedIdx.has(idx)) continue
      const candidate = byIdx.get(idx)
      if (!candidate) continue
      assignedIdx.add(idx)
      moduleIds.push(candidate.moduleId)
    }

    if (moduleIds.length > 0) {
      const domainDesc = typeof rec.domainDesc === 'string' && rec.domainDesc.trim() ? rec.domainDesc.trim().slice(0, 120) : undefined
      const rawChangeSummary = typeof rec.changeSummary === 'string' && rec.changeSummary.trim() ? rec.changeSummary.trim().slice(0, 180) : undefined
      const changeSummary = sanitizeHollowAiSummary(rawChangeSummary)
      const highlights = Array.isArray(rec.highlights)
        ? rec.highlights
            .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
            .map((h) => h.trim().slice(0, 24))
            .slice(0, 4)
        : undefined
      proposals.push({
        ...(typeof rec.id === 'string' && rec.id.trim() ? { id: rec.id.trim() } : {}),
        name: name.slice(0, 36),
        ...(domainDesc ? { domainDesc } : {}),
        ...(changeSummary ? { changeSummary } : {}),
        ...(highlights && highlights.length > 0 ? { highlights } : {}),
        moduleIds,
      })
    }
  }

  // Fallback any omitted candidates with explicit `repo / module` attribution rather than bare folder names
  const distinctRepos = new Set(candidates.map((c) => c.repo)).size
  for (const candidate of candidates) {
    if (assignedIdx.has(candidate.idx)) continue
    const isSameAsRepo = candidate.module.toLowerCase() === candidate.repo.toLowerCase() || candidate.module === 'root'
    proposals.push({
      name: isSameAsRepo ? candidate.repo : distinctRepos > 1 ? `${candidate.repo} / ${candidate.module}` : candidate.module,
      ...(candidate.repoDesc ? { domainDesc: candidate.repoDesc } : {}),
      moduleIds: [candidate.moduleId],
    })
  }

  return proposals
}

export function parseSecondPassEditorialResponse(
  rawText: string,
  draftProposals: readonly (ParsedCapabilityGroupProposal & { tempId: string })[]
): ParsedCapabilityGroupProposal[] {
  const cleaned = stripOuterPromptFence(rawText)
  const firstBrace = cleaned.indexOf('{')
  const lastBrace = cleaned.lastIndexOf('}')
  const jsonSlice = firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned
  const parsed = JSON.parse(jsonSlice) as { groups?: unknown }
  const rawGroups = Array.isArray(parsed?.groups) ? parsed.groups : []

  const refinedById = new Map<string, Record<string, unknown>>()
  for (const item of rawGroups) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.id === 'string' && rec.id.trim()) {
      refinedById.set(rec.id.trim(), rec)
    }
  }

  return draftProposals.map((draft) => {
    const ref = refinedById.get(draft.tempId)
    if (!ref) {
      const { tempId: _unused, ...rest } = draft
      return rest
    }
    const nextName = typeof ref.name === 'string' && ref.name.trim() ? ref.name.trim().slice(0, 36) : draft.name
    const nextDomain = typeof ref.domainDesc === 'string' && ref.domainDesc.trim() ? ref.domainDesc.trim().slice(0, 120) : draft.domainDesc
    const rawSummary = typeof ref.changeSummary === 'string' && ref.changeSummary.trim() ? ref.changeSummary.trim().slice(0, 180) : undefined
    const nextSummary = sanitizeHollowAiSummary(rawSummary) ?? draft.changeSummary
    const nextHighlights = Array.isArray(ref.highlights)
      ? ref.highlights
          .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
          .map((h) => h.trim().slice(0, 24))
          .slice(0, 4)
      : draft.highlights

    return {
      ...(draft.id ? { id: draft.id } : {}),
      name: nextName,
      ...(nextDomain ? { domainDesc: nextDomain } : {}),
      ...(nextSummary ? { changeSummary: nextSummary } : {}),
      ...(nextHighlights && nextHighlights.length > 0 ? { highlights: nextHighlights } : {}),
      moduleIds: draft.moduleIds,
    }
  })
}

export async function runClosedSetCapabilityClustering(params: {
  candidate: CapabilityModelCandidate
  modules: readonly PerceivedRepoModule[]
  existingGroups?: ReadonlyArray<Pick<BusinessCapabilityGroup, 'id' | 'name'>>
  locale: string
  redactionOptions?: RedactionOptions
  signal?: AbortSignal
}): Promise<ParsedCapabilityGroupProposal[]> {
  const { candidate, modules, existingGroups, locale, redactionOptions, signal } = params
  const closedCandidates = buildClosedSetCandidates(modules)
  if (closedCandidates.length === 0) return []

  const { systemPrompt, userPrompt } = buildClosedSetCapabilityPrompt({
    locale,
    candidates: closedCandidates,
    existingGroups,
  })

  const engine = redactionOptions?.enabled ? new RedactionEngine(redactionOptions, createRedactionSession()) : undefined
  const startedAt = Date.now()
  const traceId = createTraceId()

  try {
    // Pass 1: Closed-set integer (#1..#N) module-to-capability clustering
    const res = await sendAgentCompletion({
      config: { ...candidate.profile.config, temperature: 0.1, stream: false },
      profileId: candidate.profileId,
      messages: [
        { id: 'sys_cap_map', role: 'system', content: systemPrompt, createdAt: 0 },
        { id: 'usr_cap_map', role: 'user', content: userPrompt, createdAt: 0 },
      ],
      redactionEngine: engine,
      signal,
      purpose: 'chat',
    })

    let proposals = parseClosedSetCapabilityResponse(res.content || '', closedCandidates)

    // Pass 2: Dedicated AI editorial distillation over the grouped capabilities' combined commit messages, branch intents & files
    const moduleById = new Map(modules.map((m) => [m.id, m]))
    const taggedDrafts = proposals.map((p, idx) => ({ ...p, tempId: p.id || `g_${idx + 1}` }))
    const targetForRefine = taggedDrafts.slice(0, 8)
    const enrichedInputs = buildEnrichedGroupBriefingInputs(
      targetForRefine.map((d) => ({
        id: d.tempId,
        name: d.name,
        domainDesc: d.domainDesc,
        changeSummary: d.changeSummary,
        moduleIds: d.moduleIds,
      })),
      moduleById
    )

    if (enrichedInputs.length > 0 && !signal?.aborted) {
      try {
        const editorialPrompt = buildSecondPassEditorialPrompt({ locale, groups: enrichedInputs })
        const refineRes = await sendAgentCompletion({
          config: { ...candidate.profile.config, temperature: 0.1, stream: false },
          profileId: candidate.profileId,
          messages: [
            { id: 'sys_cap_refine', role: 'system', content: editorialPrompt.systemPrompt, createdAt: 0 },
            { id: 'usr_cap_refine', role: 'user', content: editorialPrompt.userPrompt, createdAt: 0 },
          ],
          redactionEngine: engine,
          signal,
          purpose: 'chat',
        })
        const refinedHead = parseSecondPassEditorialResponse(refineRes.content || '', targetForRefine)
        const untouchedTail = taggedDrafts.slice(8).map(({ tempId: _t, ...rest }) => rest)
        proposals = [...refinedHead, ...untouchedTail]
      } catch {
        // Keep Pass 1 sanitized proposals if editorial pass fails
      }
    }

    recordAgentTrace({
      traceId,
      durationMs: Date.now() - startedAt,
      status: 'success',
      provider: candidate.provider,
      model: candidate.model,
      profileName: candidate.profileName,
      userPrompt: `[CapabilityMap] ${closedCandidates.length} modules`,
      requestMessages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      toolNames: [],
      matchedSkills: [],
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: res.content || '',
      visibleContent: `${proposals.length} capability groups`,
      tokenUsage: res.usage,
    })

    return proposals
  } catch (err) {
    recordAgentTrace({
      traceId,
      durationMs: Date.now() - startedAt,
      status: 'error',
      provider: candidate.provider,
      model: candidate.model,
      profileName: candidate.profileName,
      userPrompt: `[CapabilityMap] ${closedCandidates.length} modules`,
      requestMessages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      toolNames: [],
      matchedSkills: [],
      nativeToolCalls: [],
      fallbackToolCalls: [],
      toolExecutions: [],
      rawTurnOneContent: '',
      visibleContent: '',
      error: err instanceof Error ? err.message : String(err),
    })
    throw err
  }
}
