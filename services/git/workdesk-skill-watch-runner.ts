import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import type { GitProjectView } from '@/lib/git/types'
import { DEFAULT_LOCALE, type MessageKey, normalizeLocaleCode, translateByLocale } from '@/lib/i18n'
import type { SkillWatchContextCapability } from '@/lib/skills/types'
import {
  cleanScopeList,
  dedupeWorkdeskAgentMatches,
  matchBranchPatterns,
  resolveTaskContextCapabilities,
  wildcardMatch,
  type WorkdeskAgentTask,
  type WorkdeskAgentTaskMatch,
} from '@/lib/workdesk/agent-tasks'
import { buildSelfIdentitySet, matchesAuthorIdentity } from '@/lib/workdesk/author-identity'
import { hasUserActiveOverrideInList, isWorkdeskTargetIgnoredInList } from '@/lib/workdesk/ignored-targets'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { findGlobalActiveRunByTaskId } from '@/services/agent/active-runs-registry'
import { type ActiveServerLlmTarget, parseJsonObjectFromLlm, resolveActiveServerLlmTarget } from '@/services/agent/active-server-profile'
import { callServerLlmStep, type ServerLlmStepOptions } from '@/services/agent/server-llm'
import { inspectLocalCaseIssues } from '@/services/git/case-sensitivity'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { listGitProjects } from '@/services/git/projects'
import { parsePorcelainDirtyPaths } from '@/services/git/sensitive-scan'
import {
  buildBudgetedDiffSnippet,
  collectStashDigestContext,
  collectUnpushedCommitDiffs,
  collectUpstreamSyncContext,
  extractContractDiffSignals,
  type StashDigestEntry,
  type UnpushedCommitDiffPair,
  type UpstreamSyncContext,
  WATCH_DIFF_EXCLUDES,
} from '@/services/git/watch-context-collectors'
import { buildTaskEvalSignature, readCachedTaskEvaluation, saveTrunkConflictContext, writeCachedTaskEvaluation } from '@/services/git/watch-eval-cache'
import { listServerAgentTasks, readServerWorkdeskStore, updateServerAgentTask } from '@/services/git/workdesk-agent-tasks-store'

const execFileAsync = promisify(execFile)
const GIT_TIMEOUT_MS = 4500
const GIT_MAX_BUFFER = 4 * 1024 * 1024
const DEFAULT_CONCURRENCY = 6

export interface LocalBranchStatus {
  name: string
  upstream?: string
  ahead: number
  behind: number
  gone: boolean
  author?: string
  authorEmail?: string
}

export interface UnpushedBranchCommitDigest {
  branch: string
  commits: Array<{ oid: string; subject: string }>
  files: string[]
  commitDiffs?: UnpushedCommitDiffPair[]
}

export interface LocalRepoWatchContext {
  repoKey: string
  repoAlias: string
  repoPath: string
  projectGroup?: string
  gitUserName?: string
  gitUserEmail?: string
  repoHasMyActivity?: boolean
  currentBranch: string
  defaultBranch?: string
  dirtyPaths: string[]
  dirtyDiffSnippet: string
  unpushedBranches: UnpushedBranchCommitDigest[]
  branches: LocalBranchStatus[]
  caseIssueSummaries: string[]
  upstreamSync?: UpstreamSyncContext
  stashes?: StashDigestEntry[]
  contractSignals?: string
  contextDigest?: string
}

export type PureAgentWatchStatus = 'ok' | 'no_model' | 'error'

export interface PureAgentTaskRunnerDeps {
  baseDir?: string
  locale?: string
  projects?: GitProjectView[]
  llmRunner?: (opts: ServerLlmStepOptions) => Promise<{ content: string }>
  activeTarget?: ActiveServerLlmTarget | null
  bypassCache?: boolean
  signal?: AbortSignal
  onPhase?: (phase: string, detail?: { modelLabel?: string; activeRepoCount?: number }) => void
}

async function runReadOnlyGit(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoRoot, ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: GIT_MAX_BUFFER,
    timeout: GIT_TIMEOUT_MS,
    encoding: 'utf8',
  })
  return stdout
}

function parseTrack(track: string): { ahead: number; behind: number; gone: boolean } {
  const aheadMatch = /ahead\s+(\d+)/i.exec(track)
  const behindMatch = /behind\s+(\d+)/i.exec(track)
  return {
    ahead: aheadMatch ? Number.parseInt(aheadMatch[1], 10) : 0,
    behind: behindMatch ? Number.parseInt(behindMatch[1], 10) : 0,
    gone: /\bgone\b/i.test(track),
  }
}

/**
 * Inspects one local repository read-only to build a sanitized factual context for Pure Agent Skill watch.
 * Collects specialized slices (upstream sync delta, unpushed diffs, stash digests, contract signals) on demand
 * according to enabled task capabilities. Does NOT execute AI logic or heuristics here.
 */
export async function probeLocalRepoWatchContext(project: GitProjectView, capabilities?: ReadonlySet<SkillWatchContextCapability>): Promise<LocalRepoWatchContext | null> {
  const repoPath = project.localPath?.trim()
  if (!project.local || !repoPath) return null
  if (!fs.existsSync(repoPath) || !fs.existsSync(path.join(repoPath, '.git'))) {
    return null
  }

  const repoKey = project.id || repoPath
  const repoAlias = project.label || project.name || path.basename(repoPath)

  const [branchOut, originHeadOut, porcelainOut, refsOut, caseAudit, gitUserNameOut, gitUserEmailOut] = await Promise.all([
    runReadOnlyGit(repoPath, ['symbolic-ref', '--short', 'HEAD']).catch(() => 'HEAD'),
    runReadOnlyGit(repoPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => ''),
    runReadOnlyGit(repoPath, ['status', '--porcelain', '-uall']).catch(() => ''),
    runReadOnlyGit(repoPath, ['for-each-ref', 'refs/heads', '--format=%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(authorname)%00%(authoremail)']).catch(() => ''),
    inspectLocalCaseIssues(repoPath).catch(() => ({ coreIgnoreCase: false, issues: [] })),
    runReadOnlyGit(repoPath, ['config', 'user.name']).catch(() => ''),
    runReadOnlyGit(repoPath, ['config', 'user.email']).catch(() => ''),
  ])

  const currentBranch = branchOut.trim() || 'HEAD'
  const { dirtyPaths } = parsePorcelainDirtyPaths(porcelainOut)
  for (const ci of caseAudit.issues) {
    if (ci.newPath && !dirtyPaths.includes(ci.newPath)) {
      dirtyPaths.push(ci.newPath)
    }
  }

  const branches: LocalBranchStatus[] = []
  for (const line of refsOut.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [name, upstream = '', track = '', rawAuthor = '', rawEmail = ''] = line.split('\0')
    if (!name) continue
    const parsed = parseTrack(track)
    const author = rawAuthor.trim()
    const authorEmail = rawEmail.trim().replace(/^<|>$/g, '')
    branches.push({
      name,
      ...(upstream ? { upstream } : {}),
      ...(author ? { author } : {}),
      ...(authorEmail ? { authorEmail } : {}),
      ...parsed,
    })
  }

  const gitUserName = gitUserNameOut.trim()
  const gitUserEmail = gitUserEmailOut.trim()
  const selfId = buildSelfIdentitySet([{ name: gitUserName, email: gitUserEmail }])

  const originHeadShort = originHeadOut.trim().replace(/^origin\//, '')
  const defaultBranch =
    originHeadShort || branches.find((b) => b.name === 'main')?.name || branches.find((b) => b.name === 'master')?.name || (currentBranch !== 'HEAD' ? currentBranch : undefined)

  const dirtyDiffRaw =
    dirtyPaths.length > 0 ? await runReadOnlyGit(repoPath, ['diff', 'HEAD', '--unified=1', '--no-ext-diff', '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(() => '') : ''
  const dirtyDiffSnippet = buildBudgetedDiffSnippet(dirtyDiffRaw, 2400, 900)

  const needUpstream = !capabilities || capabilities.has('upstreamSyncDelta')
  const needUnpushedDiffs = !capabilities || capabilities.has('unpushedDiffs')
  const needStashes = Boolean(capabilities?.has('stashDigest'))
  const needContracts = Boolean(capabilities?.has('crossRepoContracts'))

  const aheadBranches = branches.filter((b) => b.upstream && b.ahead > 0).slice(0, 5)
  const unpushedBranches: UnpushedBranchCommitDigest[] = []
  await Promise.all(
    aheadBranches.map(async (b) => {
      if (!b.upstream) return
      const [filesOut, logOut, commitDiffs] = await Promise.all([
        runReadOnlyGit(repoPath, ['diff', '--name-only', `${b.upstream}..refs/heads/${b.name}`]).catch(() => ''),
        runReadOnlyGit(repoPath, ['log', '-n', '10', '--format=%h%x1f%s', `${b.upstream}..refs/heads/${b.name}`]).catch(() => ''),
        needUnpushedDiffs ? collectUnpushedCommitDiffs(repoPath, b.name, b.upstream, runReadOnlyGit) : Promise.resolve(undefined),
      ])
      const files = filesOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 25)
      const commits = logOut
        .split(/\r?\n/)
        .filter(Boolean)
        .map((row) => {
          const [oid = '', subject = ''] = row.split('\x1f')
          return { oid: oid.trim(), subject: redactSensitiveContentForAi(subject.trim()) }
        })
        .filter((c) => Boolean(c.oid || c.subject))
      if (files.length > 0 || commits.length > 0) {
        unpushedBranches.push({ branch: b.name, commits, files, ...(commitDiffs?.length ? { commitDiffs } : {}) })
      }
    })
  )

  const [upstreamSync, stashes] = await Promise.all([
    needUpstream ? collectUpstreamSyncContext(repoPath, currentBranch, defaultBranch, dirtyPaths, dirtyDiffRaw, runReadOnlyGit) : Promise.resolve(undefined),
    needStashes ? collectStashDigestContext(repoPath, runReadOnlyGit) : Promise.resolve(undefined),
  ])

  const contractSignals = needContracts
    ? extractContractDiffSignals(`${dirtyDiffRaw}\n${unpushedBranches.flatMap((u) => (u.commitDiffs || []).map((d) => d.diffSnippet)).join('\n')}`)
    : ''

  const caseIssueSummaries = caseAudit.issues.map((ci) =>
    ci.kind === 'collision' ? `Case collision in index: ${ci.oldPath} vs ${ci.newPath}` : `Case-only rename: ${ci.oldPath} -> ${ci.newPath}`
  )

  const contextDigest = [
    currentBranch,
    upstreamSync?.syncSignature || '',
    dirtyPaths.slice(0, 20).join(','),
    dirtyDiffSnippet.slice(0, 300),
    unpushedBranches.map((u) => `${u.branch}:${u.commits.map((c) => c.oid).join(',')}`).join('|'),
    stashes?.map((s) => `${s.ref}:${s.subject}`).join('|') || '',
    contractSignals.slice(0, 200),
  ].join('::')

  const repoHasMyActivity =
    dirtyPaths.length > 0 ||
    Boolean(stashes?.length) ||
    branches.some(
      (b) => b.name !== defaultBranch && !b.gone && Boolean(b.author || b.authorEmail) && matchesAuthorIdentity({ author: b.author, authorEmail: b.authorEmail }, selfId)
    )

  return {
    repoKey,
    repoAlias,
    repoPath,
    projectGroup: (project.group || '').trim() || '个人项目',
    ...(gitUserName ? { gitUserName } : {}),
    ...(gitUserEmail ? { gitUserEmail } : {}),
    repoHasMyActivity,
    currentBranch,
    ...(defaultBranch ? { defaultBranch } : {}),
    dirtyPaths,
    dirtyDiffSnippet,
    unpushedBranches,
    branches,
    caseIssueSummaries,
    ...(upstreamSync ? { upstreamSync } : {}),
    ...(stashes?.length ? { stashes } : {}),
    ...(contractSignals ? { contractSignals } : {}),
    contextDigest,
  }
}

async function mapPool<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let index = 0
  async function next(): Promise<void> {
    while (index < items.length) {
      const current = index++
      results[current] = await worker(items[current])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => next()))
  return results
}

function taskMatchesRepo(task: WorkdeskAgentTask, repo: Pick<LocalRepoWatchContext, 'repoKey' | 'repoAlias' | 'repoPath'>): boolean {
  const repoPatterns = cleanScopeList(task.repoFilter)
  if (repoPatterns.length === 0 || repoPatterns.includes('*')) return true
  return wildcardMatch(repo.repoAlias, repoPatterns) || wildcardMatch(repo.repoKey, repoPatterns) || wildcardMatch(repo.repoPath, repoPatterns)
}

function repoHasRelevantActivityForTask(task: WorkdeskAgentTask, ctx: LocalRepoWatchContext, allContexts: LocalRepoWatchContext[]): boolean {
  const branchPatterns = cleanScopeList(task.branchFilter)
  const branchCtx = { defaultBranch: ctx.defaultBranch }
  const currentBranchMatches = branchPatterns.length === 0 || matchBranchPatterns(ctx.currentBranch, branchPatterns, branchCtx)
  const caps = resolveTaskContextCapabilities(task)

  const hasDirty = currentBranchMatches && ctx.dirtyPaths.length > 0
  const hasUnpushed = ctx.unpushedBranches.some((u) => branchPatterns.length === 0 || matchBranchPatterns(u.branch, branchPatterns, branchCtx))
  const hasBranchDrift = branchPatterns.length > 0 && ctx.branches.some((b) => matchBranchPatterns(b.name, branchPatterns, branchCtx) && (b.ahead > 0 || b.behind > 0 || b.gone))
  const hasCase = currentBranchMatches && ctx.caseIssueSummaries.length > 0

  if (caps.includes('crossRepoContracts') && !caps.includes('upstreamSyncDelta')) {
    const activeContractRepos = allContexts.filter((c) => Boolean(c.contractSignals || c.dirtyPaths.length > 0 || c.unpushedBranches.length > 0))
    return activeContractRepos.length >= 2 && Boolean(ctx.contractSignals || hasDirty || hasUnpushed)
  }

  const hasUpstreamSync =
    caps.includes('upstreamSyncDelta') &&
    currentBranchMatches &&
    Boolean(ctx.upstreamSync && ctx.upstreamSync.behindCount > 0 && (ctx.dirtyPaths.length > 0 || ctx.upstreamSync.aheadCount > 0))
  const hasStashCandidate = caps.includes('stashDigest') && ((ctx.stashes?.length ?? 0) > 0 || (hasDirty && Boolean(ctx.upstreamSync?.recentCommits.length)))

  return hasDirty || hasUnpushed || hasBranchDrift || hasCase || hasUpstreamSync || hasStashCandidate
}

function formatRepoContextForAgentPrompt(task: WorkdeskAgentTask, ctx: LocalRepoWatchContext): string {
  const branchPatterns = cleanScopeList(task.branchFilter)
  const branchCtx = { defaultBranch: ctx.defaultBranch }
  const caps = resolveTaskContextCapabilities(task)
  const lines: string[] = [`[Repo repoKey="${ctx.repoKey}" alias="${ctx.repoAlias}" currentBranch="${ctx.currentBranch}" defaultBranch="${ctx.defaultBranch || ''}"]`]

  const currentMatch = branchPatterns.length === 0 || matchBranchPatterns(ctx.currentBranch, branchPatterns, branchCtx)
  if (currentMatch && ctx.dirtyPaths.length > 0) {
    lines.push(`WorkingTreeDirtyFiles (${ctx.dirtyPaths.length}): ${ctx.dirtyPaths.slice(0, 25).join(', ')}`)
    if (ctx.dirtyDiffSnippet) {
      lines.push(`WorkingTreeDiffSnippet:\n${ctx.dirtyDiffSnippet.slice(0, 1800)}`)
    }
  }

  for (const u of ctx.unpushedBranches) {
    if (branchPatterns.length > 0 && !matchBranchPatterns(u.branch, branchPatterns, branchCtx)) continue
    lines.push(`UnpushedBranch "${u.branch}" Files: ${u.files.slice(0, 20).join(', ')}`)
    if (u.commits.length > 0) {
      lines.push(`UnpushedCommits: ${u.commits.map((c) => `${c.oid}:${c.subject}`).join(' | ')}`)
    }
    if (caps.includes('unpushedDiffs') && u.commitDiffs?.length) {
      for (const pair of u.commitDiffs) {
        if (!pair.diffSnippet) continue
        lines.push(`UnpushedCommitDiff ${pair.oid} ("${pair.subject}"):\n${pair.diffSnippet}`)
      }
    }
  }

  if (caps.includes('upstreamSyncDelta') && currentMatch && ctx.upstreamSync) {
    const up = ctx.upstreamSync
    lines.push(`UpstreamSyncTarget "${up.targetRef}": behind=${up.behindCount}, ahead=${up.aheadCount}, mergeBase=${up.mergeBase}`)
    if (up.recentCommits.length > 0) {
      lines.push(`UpstreamRecentCommits (${up.recentCommits.length}):\n${up.recentCommits.map((c) => `- ${c.oid} (${c.author}): ${c.subject}`).join('\n')}`)
    }
    if (up.upstreamChangedFiles.length > 0) {
      lines.push(`UpstreamChangedFiles (${up.upstreamChangedFiles.length}): ${up.upstreamChangedFiles.slice(0, 30).join(', ')}`)
    }
    if (up.predictedConflictFiles.length > 0) {
      lines.push(`PredictedMergeTreeConflictFiles: ${up.predictedConflictFiles.join(', ')}`)
    }
    if (up.overlappingFiles.length > 0) {
      lines.push(`OverlappingFilesWithLocalWork: ${up.overlappingFiles.join(', ')}`)
    }
    if (up.overlappingUpstreamHunks) {
      lines.push(`OverlappingUpstreamHunks:\n${up.overlappingUpstreamHunks}`)
    }
    if (up.upstreamRemovedSymbols.length > 0) {
      lines.push(`UpstreamRemovedImportsOrSymbols:\n${up.upstreamRemovedSymbols.join('\n')}`)
    }
    if (up.removedDependencies.length > 0) {
      lines.push(`UpstreamRemovedDependencies:\n${up.removedDependencies.map((d) => `- ${d.manifest}: ${d.packageName} (${d.removedLine})`).join('\n')}`)
    }
    if (up.ignoredDependencyUpgrades.length > 0) {
      lines.push(`BenignDependencyVersionProgressions (ignore unless deletion/conflict): ${up.ignoredDependencyUpgrades.join(', ')}`)
    }
    if (up.localAddedImportsOrDeps.length > 0) {
      lines.push(`LocalAddedImportsOrDependencies:\n${up.localAddedImportsOrDeps.join('\n')}`)
    }
  }

  if (caps.includes('stashDigest') && ctx.stashes?.length) {
    lines.push(`LocalStashes (${ctx.stashes.length}):\n${ctx.stashes.map((s) => `- ${s.ref}: ${s.subject}${s.diffSnippet ? `\n${s.diffSnippet.slice(0, 420)}` : ''}`).join('\n')}`)
  }

  if (caps.includes('crossRepoContracts') && ctx.contractSignals) {
    lines.push(`ContractOrApiSchemaChanges:\n${ctx.contractSignals}`)
  }

  for (const b of ctx.branches) {
    if (!b.ahead && !b.behind && !b.gone) continue
    if (branchPatterns.length > 0 && !matchBranchPatterns(b.name, branchPatterns, branchCtx)) continue
    lines.push(`BranchState "${b.name}": ahead=${b.ahead}, behind=${b.behind}${b.gone ? ', upstream=gone' : ''}`)
  }

  if (currentMatch && ctx.caseIssueSummaries.length > 0) {
    lines.push(`CaseIssues: ${ctx.caseIssueSummaries.join('; ')}`)
  }

  return lines.join('\n')
}

interface AgentWatchLlmHit {
  repoKey?: string
  repoAlias?: string
  branch?: string
  targetBranch?: string
  commit?: string
  paths?: string[]
  codeSnippet?: string
  severity?: 'blocking' | 'warning' | 'info'
  summary?: string
}

/**
 * Pure Agent evaluation for a Skill Watch task. Never falls back to hardcoded regex/keyword guesses.
 */
export async function evaluateAgentTaskWithPureAgent(
  task: WorkdeskAgentTask,
  contexts: LocalRepoWatchContext[],
  deps?: Pick<PureAgentTaskRunnerDeps, 'locale' | 'llmRunner' | 'activeTarget' | 'baseDir' | 'bypassCache' | 'signal' | 'onPhase'>,
  now: number = Date.now()
): Promise<{ status: PureAgentWatchStatus; message?: string; matches: WorkdeskAgentTaskMatch[] }> {
  if (!task.enabled) {
    return { status: 'ok', matches: [] }
  }

  const caps = resolveTaskContextCapabilities(task)
  const storeSnapshot = readServerWorkdeskStore(deps?.baseDir)
  const ignoredTargets = storeSnapshot?.ignoredTargets
  const needsRemoteSync = caps.includes('upstreamSyncDelta')
  const scopedRepos = contexts.filter((ctx) => {
    if (!taskMatchesRepo(task, ctx) || !repoHasRelevantActivityForTask(task, ctx, contexts)) return false
    if (isWorkdeskTargetIgnoredInList(ignoredTargets, task.id, ctx.repoKey, ctx.repoAlias)) return false
    if (
      needsRemoteSync &&
      isWorkdeskTargetIgnoredInList(ignoredTargets, 'sync-default-branches', ctx.repoKey, ctx.repoAlias) &&
      !hasUserActiveOverrideInList(ignoredTargets, task.id, ctx.repoKey, ctx.repoAlias)
    ) {
      return false
    }
    return true
  })
  if (scopedRepos.length === 0) {
    return { status: 'ok', matches: [] }
  }
  const evalSignature = buildTaskEvalSignature(
    task,
    scopedRepos.map((r) => ({
      repoKey: r.repoKey,
      branch: r.currentBranch,
      digest: r.contextDigest || `${r.dirtyPaths.length}:${r.unpushedBranches.length}`,
    }))
  )

  if (!deps?.bypassCache) {
    const cached = readCachedTaskEvaluation(task.id, evalSignature, deps?.baseDir)
    if (cached !== null) {
      return { status: 'ok', matches: cached }
    }
  }

  const locale = deps?.locale || DEFAULT_LOCALE
  const target = deps?.activeTarget !== undefined ? deps.activeTarget : resolveActiveServerLlmTarget()
  if (!target) {
    return {
      status: 'no_model',
      message: translateByLocale(locale, 'workdesk.customTasks.noModelBanner' as MessageKey),
      matches: [],
    }
  }

  const repoPayload = scopedRepos
    .slice(0, 12)
    .map((ctx) => formatRepoContextForAgentPrompt(task, ctx))
    .join('\n\n')
    .slice(0, 18000)

  const summaryLang = normalizeLocaleCode(locale) === 'en' ? 'English' : `locale "${locale}"`
  const systemPrompt = [
    'You are Yggi, running a user-configured Workdesk Skill Watch rule via pure AI semantic evaluation.',
    'Carefully read the Skill Watch rule instructions and inspect the sanitized repository contexts provided below.',
    'Report ONLY repositories/branches that genuinely satisfy the user custom rule. Do NOT invent findings when a repo does not match the rule.',
    `Respond strictly with valid JSON: {"matches":[{"repoKey":"...","repoAlias":"...","branch":"...","targetBranch":"optional compared branch e.g. origin/main","commit":"optional short oid","paths":["..."],"codeSnippet":"optional 1-6 exact offending/deleted/changed lines","severity":"blocking"|"warning"|"info","summary":"Concise ${summaryLang} explanation of what matched the rule"}]}`,
    'If nothing matches the rule, respond with {"matches":[]}.',
  ].join('\n')

  const userPrompt = [
    `Skill Title: ${task.title}`,
    task.description ? `Description: ${task.description}` : '',
    `User Rule / Skill Instruction:\n${task.instruction}`,
    task.branchFilter?.length ? `Branch Scope Filter: ${task.branchFilter.join(', ')}` : '',
    task.pathFilter?.length ? `Path Focus Hint: ${task.pathFilter.join(', ')}` : '',
    `\nRepository Contexts (${scopedRepos.length}):\n${repoPayload}`,
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const modelLabel = target.profileName || target.config.model || target.config.provider
    deps?.onPhase?.(
      translateByLocale(locale, 'workdesk.customTasks.watchEvalModelPhase' as MessageKey, {
        model: modelLabel,
        shown: Math.min(scopedRepos.length, 12),
        total: scopedRepos.length,
      }),
      {
        modelLabel,
        activeRepoCount: scopedRepos.length,
      }
    )
    const runLlm = deps?.llmRunner ?? callServerLlmStep
    const llmRes = await runLlm({
      profileId: target.profileId,
      config: target.config,
      signal: deps?.signal,
      messages: [
        { id: 'sys', role: 'system', content: systemPrompt },
        { id: 'usr', role: 'user', content: userPrompt },
      ],
    })
    if (deps?.signal?.aborted) {
      return { status: 'error', message: translateByLocale(locale, 'workdesk.customTasks.watchCancelled' as MessageKey), matches: [] }
    }

    const parsed = parseJsonObjectFromLlm<{ matches?: AgentWatchLlmHit[] }>(llmRes.content || '')
    const rawHits = Array.isArray(parsed?.matches) ? parsed.matches : []
    const matches: WorkdeskAgentTaskMatch[] = []

    for (const hit of rawHits) {
      if (!hit || typeof hit.summary !== 'string' || !hit.summary.trim()) continue
      const matchedRepo = scopedRepos.find(
        (c) =>
          (typeof hit.repoKey === 'string' && c.repoKey === hit.repoKey) || (typeof hit.repoAlias === 'string' && c.repoAlias.toLowerCase() === hit.repoAlias.trim().toLowerCase())
      )
      if (!matchedRepo) continue
      const severity = hit.severity === 'blocking' || hit.severity === 'warning' || hit.severity === 'info' ? hit.severity : 'warning'
      const branch = typeof hit.branch === 'string' && hit.branch.trim() ? hit.branch.trim() : matchedRepo.currentBranch
      const targetBranch =
        (typeof hit.targetBranch === 'string' && hit.targetBranch.trim()) || (caps.includes('upstreamSyncDelta') ? matchedRepo.upstreamSync?.targetRef : undefined)
      const commit = typeof hit.commit === 'string' && hit.commit.trim() ? hit.commit.trim() : matchedRepo.unpushedBranches.find((u) => u.branch === branch)?.commits?.[0]?.oid
      const codeSnippet = typeof hit.codeSnippet === 'string' && hit.codeSnippet.trim() ? redactSensitiveContentForAi(hit.codeSnippet.trim().slice(0, 800)) : undefined
      const isDirtyRef = branch === matchedRepo.currentBranch && matchedRepo.dirtyPaths.length > 0
      const branchMeta = matchedRepo.branches.find((b) => b.name === branch)
      const selfId = buildSelfIdentitySet([{ name: matchedRepo.gitUserName, email: matchedRepo.gitUserEmail }])
      const isPrimaryTarget = branch === matchedRepo.defaultBranch && !isDirtyRef
      const matchAuthor = isDirtyRef ? matchedRepo.gitUserName || branchMeta?.author : branchMeta?.author
      const matchEmail = isDirtyRef ? matchedRepo.gitUserEmail || branchMeta?.authorEmail : branchMeta?.authorEmail
      const isMine = isDirtyRef
        ? true
        : isPrimaryTarget
          ? Boolean(matchedRepo.repoHasMyActivity)
          : matchAuthor || matchEmail
            ? matchesAuthorIdentity({ author: matchAuthor, authorEmail: matchEmail }, selfId)
            : Boolean(matchedRepo.repoHasMyActivity)
      matches.push({
        matchedAt: now,
        repoKey: matchedRepo.repoKey,
        repoAlias: matchedRepo.repoAlias,
        ...(matchedRepo.projectGroup ? { projectGroup: matchedRepo.projectGroup } : {}),
        branch,
        ...(targetBranch && targetBranch !== branch ? { targetBranch } : {}),
        ...(commit ? { commit } : {}),
        ...(matchAuthor ? { author: matchAuthor } : {}),
        ...(matchEmail ? { authorEmail: matchEmail } : {}),
        isMine,
        repoHasMyActivity: Boolean(matchedRepo.repoHasMyActivity),
        ...(Array.isArray(hit.paths) && hit.paths.length > 0 ? { paths: hit.paths.map(String).filter(Boolean).slice(0, 12) } : {}),
        ...(codeSnippet ? { codeSnippet } : {}),
        severity,
        summary: hit.summary.trim(),
        detailsUrl: isDirtyRef ? `/worktree?repo=${encodeURIComponent(matchedRepo.repoPath)}` : `/git?repo=${encodeURIComponent(matchedRepo.repoPath)}`,
      })
    }

    const dedupedMatches = dedupeWorkdeskAgentMatches(matches)
    writeCachedTaskEvaluation(task.id, evalSignature, dedupedMatches, deps?.baseDir)

    if (caps.includes('upstreamSyncDelta')) {
      for (const ctx of scopedRepos) {
        if (!ctx.upstreamSync) continue
        const repoMatch = dedupedMatches.find((m) => m.repoKey === ctx.repoKey)
        saveTrunkConflictContext(
          {
            repoKey: ctx.repoKey,
            repoAlias: ctx.repoAlias,
            repoPath: ctx.repoPath,
            branch: ctx.currentBranch,
            targetRef: ctx.upstreamSync.targetRef,
            behindCount: ctx.upstreamSync.behindCount,
            recentCommitsSummary: ctx.upstreamSync.recentCommits.slice(0, 12).map((c) => `${c.oid} (${c.author}): ${c.subject}`),
            upstreamRemovedSymbols: ctx.upstreamSync.upstreamRemovedSymbols.slice(0, 15),
            removedDependencies: ctx.upstreamSync.removedDependencies.map((d) => `${d.manifest}: ${d.packageName}`),
            predictedConflictFiles: ctx.upstreamSync.predictedConflictFiles,
            ...(repoMatch?.summary ? { aiSummary: repoMatch.summary } : {}),
            updatedAt: now,
          },
          deps?.baseDir
        )
      }
    }

    return { status: 'ok', matches: dedupedMatches }
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : translateByLocale(locale, 'workdesk.customTasks.watchFailed' as MessageKey),
      matches: [],
    }
  }
}

export async function resolveTargetRepoContexts(taskList: WorkdeskAgentTask[], explicitProjects?: GitProjectView[]): Promise<LocalRepoWatchContext[]> {
  const projects = explicitProjects || listGitProjects()
  const localProjects = projects.filter((p) => p.local && Boolean(p.localPath))
  const requiredCapabilities = new Set<SkillWatchContextCapability>()
  for (const task of taskList) {
    if (!task.enabled) continue
    for (const cap of resolveTaskContextCapabilities(task)) {
      requiredCapabilities.add(cap)
    }
  }
  const relevant = localProjects.filter((proj) =>
    taskList.some((task) => {
      if (!task.enabled) return false
      return taskMatchesRepo(task, {
        repoKey: proj.id || proj.localPath,
        repoAlias: proj.label || proj.name,
        repoPath: proj.localPath,
      })
    })
  )
  const rawContexts = await mapPool(relevant, DEFAULT_CONCURRENCY, (proj) => probeLocalRepoWatchContext(proj, requiredCapabilities))
  return rawContexts.filter((c): c is LocalRepoWatchContext => c !== null)
}

/**
 * Runs a single Workdesk Skill Watch task using Pure Agent semantic evaluation across all matching local repositories.
 */
export async function runServerAgentWorkdeskTaskWithLiveScan(
  taskId: string,
  options?: PureAgentTaskRunnerDeps & { snapshotId?: string }
): Promise<{ ok: true; task: WorkdeskAgentTask; matches: WorkdeskAgentTaskMatch[] } | { ok: false; error: string }> {
  const tasks = listServerAgentTasks(options?.baseDir)
  const task = tasks.find((t) => t.id === taskId)
  if (!task) {
    return { ok: false, error: `Agent Workdesk task "${taskId}" was not found.` }
  }

  const contexts = await resolveTargetRepoContexts([task], options?.projects)
  const evalRes = await evaluateAgentTaskWithPureAgent(task, contexts, {
    locale: options?.locale,
    llmRunner: options?.llmRunner,
    activeTarget: options?.activeTarget,
    baseDir: options?.baseDir,
    bypassCache: options?.bypassCache ?? true,
  })
  const now = Date.now()
  const updatedRes = updateServerAgentTask(
    task.id,
    {
      lastRunAt: now,
      lastRunStatus: evalRes.status,
      lastRunMessage: evalRes.message || '',
      lastResults: evalRes.matches,
    },
    options?.baseDir
  )
  if (!updatedRes.ok) return updatedRes
  return { ok: true, task: updatedRes.task, matches: evalRes.matches }
}

/**
 * Probes local repositories once and runs Pure Agent evaluation for all enabled Workdesk Skill Watch tasks.
 */
export async function runAllEnabledServerWorkdeskTasksLive(options?: PureAgentTaskRunnerDeps): Promise<{ tasks: WorkdeskAgentTask[] }> {
  const tasks = listServerAgentTasks(options?.baseDir)
  const enabledTasks = tasks.filter((t) => t.enabled && !t.activeRunId && !findGlobalActiveRunByTaskId(t.id))
  if (enabledTasks.length === 0) {
    return { tasks }
  }

  const contexts = await resolveTargetRepoContexts(enabledTasks, options?.projects)
  const now = Date.now()

  await Promise.all(
    enabledTasks.map(async (task) => {
      const evalRes = await evaluateAgentTaskWithPureAgent(
        task,
        contexts,
        {
          locale: options?.locale,
          llmRunner: options?.llmRunner,
          activeTarget: options?.activeTarget,
          baseDir: options?.baseDir,
          bypassCache: options?.bypassCache,
        },
        now
      )
      updateServerAgentTask(
        task.id,
        {
          lastRunAt: now,
          lastRunStatus: evalRes.status,
          lastRunMessage: evalRes.message || '',
          lastResults: evalRes.matches,
        },
        options?.baseDir
      )
    })
  )

  return { tasks: listServerAgentTasks(options?.baseDir) }
}

/**
 * Runs enabled Skill Watch tasks subscribed to `sync` after remote Fetch/Pull completes.
 * Evaluates only matching repositories unless a task requires cross-repo correlation.
 */
export async function runSyncTriggeredWatchTasks(repoPath?: string, options?: PureAgentTaskRunnerDeps): Promise<{ tasks: WorkdeskAgentTask[] }> {
  const tasks = listServerAgentTasks(options?.baseDir)
  const syncTasks = tasks.filter(
    (t) => t.enabled && !t.activeRunId && !findGlobalActiveRunByTaskId(t.id) && (t.events?.includes('sync') || resolveTaskContextCapabilities(t).includes('upstreamSyncDelta'))
  )
  if (syncTasks.length === 0) {
    return { tasks }
  }

  const normalizedRepo = repoPath?.trim() ? path.resolve(repoPath.trim()) : ''
  const projects = options?.projects || listGitProjects()
  const needsCrossRepo = syncTasks.some((t) => resolveTaskContextCapabilities(t).includes('crossRepoContracts'))
  const scopedProjects =
    normalizedRepo && !needsCrossRepo ? projects.filter((p) => p.local && p.localPath && (p.localPath === repoPath || path.resolve(p.localPath) === normalizedRepo)) : projects

  const contexts = await resolveTargetRepoContexts(syncTasks, scopedProjects)
  const now = Date.now()
  await Promise.all(
    syncTasks.map(async (task) => {
      const evalRes = await evaluateAgentTaskWithPureAgent(
        task,
        contexts,
        {
          locale: options?.locale,
          llmRunner: options?.llmRunner,
          activeTarget: options?.activeTarget,
          baseDir: options?.baseDir,
          bypassCache: options?.bypassCache,
        },
        now
      )
      updateServerAgentTask(
        task.id,
        {
          lastRunAt: now,
          lastRunStatus: evalRes.status,
          lastRunMessage: evalRes.message || '',
          lastResults: evalRes.matches,
        },
        options?.baseDir
      )
    })
  )
  return { tasks: listServerAgentTasks(options?.baseDir) }
}
