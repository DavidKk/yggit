import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'

/**
 * Patterns matching zero-information Git commit noise (branch syncs, formatting, WIP, hollow 1-phrase platitudes).
 */
const PROCESS_NOISE_PATTERNS: readonly RegExp[] = [
  /^(?:wip|tmp|temp|test|testing|debug|nit|typo|types?|fmt|format|formatting|lint|linting|eslint|prettier)\b[\s:.-]*$/i,
  /^(?:fix|resolve|clean\s*up)\s+(?:lint|eslint|prettier|typecheck|tsc|format|formatting|merge\s+conflicts?|conflicts?|ci|typo|types?)\b/i,
  /^(?:sync|merge|rebase|pull)\s+(?:branch|master|main|dev|develop|trunk|upstream|auto_deve|origin|with\s+\w+|from\s+\w+)\b/i,
  /^(?:bump|upgrade|chore:?)\s*(?:version|deps|dependencies|lockfile|package-lock|pnpm-lock)?\s*v?\d*(?:\.\d+)*$/i,
  /^v?\d+\.\d+\.\d+(?:-[\w.]+)?$/,
  /^(?:同步|合并|拉取|更新|解决)(?:一下|了)?(?:主干|分支|代码|远端|远程|冲突|master|main|dev|auto_deve)[\s。！!.,，]*$/i,
  /^(?:修复|解决|调整|处理)(?:一下|了)?\s*(?:lint|eslint|ts|类型|格式|格式化|代码格式|拼写|冲突)[\s。！!.,，]*$/i,
]

const HOLLOW_PLATITUDE_PATTERNS: readonly RegExp[] = [
  /^(?:update|updated|fix|fixed|modify|modified|change|changed|refactor|refactored|optimize|optimized|improve|improved)(?:\s+(?:some|the|core|related|minor|management|system))?(?:\s+(?:code|files?|info|information|content|contents|logic|issues?|bugs?|problems?|data|data\s+processing|processing|config|configuration|details?|stuff))?[\s.!]*$/i,
  /^(?:更新|修改|修复|优化|调整|改进|完善|整理|处理|补充)(?:了)?(?:一些|部分|相关|核心|核心管理|系统|若干|少量|一下)?(?:的)?(?:代码|文件|内容|信息|问题|错误|bug|逻辑|管理逻辑|数据处理|处理逻辑|核心逻辑|功能|配置|配置信息|细节|文案|样式)[\s。！!.,，]*$/i,
]

/**
 * Sentences/clauses inside AI-generated bullet lists that carry zero concrete engineering signal.
 */
const HOLLOW_AI_CLAUSE_PATTERNS: readonly RegExp[] = [
  /^(?:[-*+]\s*)?(?:同步|合并|拉取)了?(?:相关|最新|主干|远程)?(?:分支|代码|提交)[。.;；!！]*$/i,
  /^(?:[-*+]\s*)?(?:更新|修改|修复|优化|改进|调整)了?(?:一些|部分|相关|若干)?(?:信息|内容|代码|问题|逻辑|数据处理)(?:[，,]\s*(?:优化|改进|修复|更新)了?(?:一些|部分|相关|核心)?(?:信息|内容|逻辑|数据处理|系统性能))?[。.;；!！]*$/i,
  /^(?:[-*+]\s*)?(?:synced|merged)\s+(?:branches|branch|code|trunk|main|master)[.!]*$/i,
  /^(?:[-*+]\s*)?(?:updated|fixed|improved)\s+(?:some\s+|related\s+|core\s+)?(?:information|content|code|issues|logic|data\s+processing)[.!]*$/i,
]

/**
 * Returns `true` when a cleaned commit subject is pure process noise or a hollow generic phrase
 * (e.g. "sync branch", "fix bug", "更新了信息", "修复问题", "同步分支").
 */
export function isLowInformationCommitSubject(subject: string): boolean {
  const s = subject.trim()
  if (!s || s.length < 3) return true
  if (PROCESS_NOISE_PATTERNS.some((re) => re.test(s))) return true
  if (HOLLOW_PLATITUDE_PATTERNS.some((re) => re.test(s))) return true
  return false
}

/**
 * Filter and rank commit messages so substantive feature/bugfix commits take priority
 * and hollow noise ("同步分支", "修复内容", "fix lint", "update") is excluded.
 */
export function filterHighSignalCommitMessages(subjects: readonly string[], limit = 6): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of subjects) {
    const clean = raw.trim()
    if (!clean || isLowInformationCommitSubject(clean)) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
    if (out.length >= limit) break
  }
  return out
}

/**
 * Extract human-readable feature intent slugs from active non-primary branch names
 * (e.g. `feature/JZY-2944/ai_create_theme_tool` -> `JZY-2944: ai create theme tool`)
 * to assist AI understanding when individual commit messages were terse.
 */
export function extractSemanticBranchIntents(modules: readonly PerceivedRepoModule[], limit = 4): string[] {
  const intents: string[] = []
  const seen = new Set<string>()
  for (const mod of modules) {
    for (const br of mod.branches) {
      if (br.isPrimary) continue
      const clean = br.branchName
        .replace(/^origin\//i, '')
        .replace(/^(?:feat|feature|fix|hotfix|refactor|chore|perf)\//i, '')
        .trim()
      if (!clean || /^(?:auto_|release|test|stg|pre|uat|dev|master|main)/i.test(clean)) continue
      const readable = clean.replace(/[/._-]+/g, ' ').trim()
      if (readable.length < 4) continue
      const low = readable.toLowerCase()
      if (seen.has(low)) continue
      seen.add(low)
      intents.push(readable)
      if (intents.length >= limit) return intents
    }
  }
  return intents
}

/**
 * Strip zero-information filler bullets or trailing empty clauses from AI-generated `changeSummary`
 * while preserving concrete technical/business points.
 */
export function sanitizeHollowAiSummary(rawSummary: string | undefined): string | undefined {
  if (!rawSummary?.trim()) return undefined

  const lines = rawSummary
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const isHollowClause = (clause: string): boolean => {
    const body = clause
      .replace(/^(?:[-*+]|\d+\.)\s+/, '')
      .replace(/^(?:并|同时|以及)/, '')
      .trim()
    if (!body) return true
    return isLowInformationCommitSubject(body) || HOLLOW_AI_CLAUSE_PATTERNS.some((re) => re.test(body))
  }

  const kept: string[] = []
  for (const line of lines) {
    const prefixMatch = /^((?:[-*+]|\d+\.)\s+)/.exec(line)
    const bulletPrefix = prefixMatch?.[1] || ''
    const rawBody = bulletPrefix ? line.slice(bulletPrefix.length) : line
    const clauses = rawBody
      .split(/[，,；;]/)
      .map((c) => c.trim().replace(/[。!！.]+$/, ''))
      .filter(Boolean)

    const substantiveClauses = clauses.filter((c) => !isHollowClause(c))
    if (substantiveClauses.length === 0) continue

    kept.push(`${bulletPrefix}${substantiveClauses.join('，')}`)
  }

  if (kept.length === 0) return undefined
  return kept.join('\n')
}

export interface EnrichedGroupBriefingInput {
  id: string
  draftName: string
  draftDomainDesc?: string
  draftChangeSummary?: string
  reposAndModules: string[]
  commitMessages: string[]
  branchIntents: string[]
  keyFiles: string[]
}

/**
 * Assemble consolidated commit, feature-branch, and file-architecture context per grouped capability
 * for the 2nd-pass AI editorial distillation.
 */
export function buildEnrichedGroupBriefingInputs(
  groups: ReadonlyArray<{
    id: string
    name: string
    domainDesc?: string
    changeSummary?: string
    moduleIds: string[]
  }>,
  moduleById: ReadonlyMap<string, PerceivedRepoModule>
): EnrichedGroupBriefingInput[] {
  const inputs: EnrichedGroupBriefingInput[] = []

  for (const g of groups) {
    const matched = g.moduleIds.map((id) => moduleById.get(id)).filter((m): m is PerceivedRepoModule => Boolean(m))
    if (matched.length === 0) continue

    const rawCommits = matched.flatMap((m) => m.recentSubjects || [])
    const commitMessages = filterHighSignalCommitMessages(rawCommits, 8)
    const branchIntents = extractSemanticBranchIntents(matched, 4)
    const keyFiles = Array.from(
      new Set(matched.flatMap((m) => m.sampleFiles.map((sf) => sf.path)).filter((p) => !/(?:lock\.json|pnpm-lock\.yaml|yarn\.lock|\.snap)$/i.test(p)))
    ).slice(0, 6)

    inputs.push({
      id: g.id,
      draftName: g.name,
      draftDomainDesc: g.domainDesc,
      draftChangeSummary: g.changeSummary,
      reposAndModules: matched.map((m) => `${m.repoName}/${m.moduleKey}`).slice(0, 6),
      commitMessages,
      branchIntents,
      keyFiles,
    })
  }

  return inputs
}

export function buildSecondPassEditorialPrompt(params: { locale: string; groups: readonly EnrichedGroupBriefingInput[] }): { systemPrompt: string; userPrompt: string } {
  const { locale, groups } = params
  const langRule = locale.startsWith('zh-TW') ? 'Use concise Traditional Chinese.' : locale.startsWith('zh') ? 'Use concise Simplified Chinese.' : 'Use concise English.'

  const systemPrompt = [
    'You are a Principal Engineer editing a software situational dashboard.',
    langRule,
    'Your task: Refine each capability group’s `name`, `domainDesc`, `changeSummary`, and `highlights` by deeply understanding its `commitMessages`, `branchIntents`, and `keyFiles` together.',
    'Strict Editorial Rules:',
    '1. PURGE ALL NOISE & PLATITUDES: Completely eliminate zero-information phrases such as "updated some info / 更新了相关信息", "fixed content / 修复了内容或问题", "synced branch / 同步了分支", "improved data processing or core logic / 优化了核心逻辑或数据处理", or mechanical filename lists ("updated a.go, b.go").',
    '2. SYNTHESIZE CONCRETE INTENT: Combine commit messages, feature branch slugs, and code file paths to state the SPECIFIC business rule, UI workflow, protocol, API, or defect that changed (e.g. "- 新增后台密码复杂度策略与多语言提示\\n- 修复租户初始化默认角色绑定缺失").',
    '3. BE HONEST WHEN MINOR: If a group only touched routine build/dependency/config maintenance with no substantive feature change, write 1 short factual bullet (<= 14 chars, e.g. "- 常规构建与依赖配置维护") instead of inventing vague filler.',
    '4. Format `changeSummary` as 1-2 short Markdown bullets (`- ...`, <= 36 Chinese chars or 18 English words per bullet). Keep `id` unchanged.',
    '5. Output STRICT JSON ONLY: {"groups":[{"id":"...","name":"...","domainDesc":"...","changeSummary":"- ...","highlights":["..."]}]}.',
  ].join('\n')

  return {
    systemPrompt,
    userPrompt: JSON.stringify({
      groups: groups.map((g) => ({
        id: g.id,
        draftName: g.draftName,
        modules: g.reposAndModules,
        ...(g.commitMessages.length > 0 ? { commitMessages: g.commitMessages } : {}),
        ...(g.branchIntents.length > 0 ? { branchIntents: g.branchIntents } : {}),
        ...(g.keyFiles.length > 0 ? { keyFiles: g.keyFiles } : {}),
      })),
    }),
  }
}
