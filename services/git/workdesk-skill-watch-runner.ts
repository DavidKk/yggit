import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

import type { GitProjectView } from '@/lib/git/types'
import {
  cleanScopeList,
  dedupeWorkdeskAgentMatches,
  evaluateAgentTaskAgainstDelta,
  wildcardMatch,
  type WorkdeskAgentTask,
  type WorkdeskAgentTaskMatch,
} from '@/lib/workdesk/agent-tasks'
import type { WorkdeskStoreData } from '@/lib/workdesk/types'
import { inspectLocalCaseIssues } from '@/services/git/case-sensitivity'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { listGitProjects } from '@/services/git/projects'
import { listServerAgentTasks, readServerWorkdeskStore, updateServerAgentTask } from '@/services/git/workdesk-agent-tasks-store'
import { listLatestStagedDeltaBundles, readStagedDeltaBundle } from '@/services/git/workdesk-delta-store'

const execFileAsync = promisify(execFile)
const GIT_TIMEOUT_MS = 4500
const GIT_MAX_BUFFER = 4 * 1024 * 1024
const DEFAULT_CONCURRENCY = 6

interface LocalBranchStatus {
  name: string
  upstream?: string
  ahead: number
  behind: number
  gone: boolean
}

export interface LocalRepoWatchSnapshot {
  repoKey: string
  repoAlias: string
  repoPath: string
  currentBranch: string
  dirtyPaths: string[]
  unpushedByBranch: Record<string, string[]>
  branches: LocalBranchStatus[]
  caseIssueSummaries: string[]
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

function parseDirtyPaths(porcelain: string): string[] {
  const paths = new Set<string>()
  for (const raw of porcelain.split(/\r?\n/)) {
    if (raw.length < 4) continue
    let filePart = raw.slice(3).trim()
    if (filePart.includes(' -> ')) {
      filePart = filePart.split(' -> ').pop() || filePart
    }
    filePart = filePart.replace(/^"|"$/g, '').replace(/\\"/g, '"')
    if (filePart && !filePart.endsWith('/')) paths.add(filePart)
  }
  return [...paths]
}

/**
 * Inspects a single local Git repository cleanly using read-only git flags.
 */
export async function probeLocalRepoForSkillWatch(project: GitProjectView): Promise<LocalRepoWatchSnapshot | null> {
  const repoPath = project.localPath?.trim()
  if (!project.local || !repoPath) return null
  if (!fs.existsSync(repoPath) || !fs.existsSync(path.join(repoPath, '.git'))) {
    return null
  }

  const repoKey = project.id || repoPath
  const repoAlias = project.label || project.name || path.basename(repoPath)

  const [branchOut, porcelainOut, refsOut, caseAudit] = await Promise.all([
    runReadOnlyGit(repoPath, ['symbolic-ref', '--short', 'HEAD']).catch(() => 'HEAD'),
    runReadOnlyGit(repoPath, ['status', '--porcelain', '-uall']).catch(() => ''),
    runReadOnlyGit(repoPath, ['for-each-ref', 'refs/heads', '--format=%(refname:short)%00%(upstream:short)%00%(upstream:track)']).catch(() => ''),
    inspectLocalCaseIssues(repoPath).catch(() => ({ coreIgnoreCase: false, issues: [] })),
  ])

  const currentBranch = branchOut.trim() || 'HEAD'
  const dirtyPaths = parseDirtyPaths(porcelainOut)
  for (const ci of caseAudit.issues) {
    if (ci.newPath && !dirtyPaths.includes(ci.newPath)) {
      dirtyPaths.push(ci.newPath)
    }
  }

  const branches: LocalBranchStatus[] = []
  for (const line of refsOut.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [name, upstream = '', track = ''] = line.split('\0')
    if (!name) continue
    const parsed = parseTrack(track)
    branches.push({ name, ...(upstream ? { upstream } : {}), ...parsed })
  }

  const unpushedByBranch: Record<string, string[]> = {}
  const aheadBranches = branches.filter((b) => b.upstream && b.ahead > 0).slice(0, 6)
  await Promise.all(
    aheadBranches.map(async (b) => {
      const filesRaw = await runReadOnlyGit(repoPath, ['diff', '--name-only', `${b.upstream}..refs/heads/${b.name}`]).catch(() => '')
      const changed = filesRaw
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (changed.length > 0) {
        unpushedByBranch[b.name] = changed
      }
    })
  )

  const caseIssueSummaries = caseAudit.issues.map((i) => (i.kind === 'collision' ? `Collision: ${i.paths.join(' / ')}` : `Case rename: ${i.oldPath} -> ${i.newPath}`))

  return {
    repoKey,
    repoAlias,
    repoPath,
    currentBranch,
    dirtyPaths,
    unpushedByBranch,
    branches,
    caseIssueSummaries,
  }
}

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let nextIdx = 0
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

function taskNeedsRepoSnapshot(task: WorkdeskAgentTask, snap: LocalRepoWatchSnapshot): boolean {
  const repoPatterns = cleanScopeList(task.repoFilter)
  if (repoPatterns.length === 0 || repoPatterns.includes('*')) return true
  return wildcardMatch(snap.repoAlias, repoPatterns) || wildcardMatch(snap.repoKey, repoPatterns) || wildcardMatch(snap.repoPath, repoPatterns)
}

/**
 * Evaluates an enabled Workdesk agent watch task against a live repository snapshot.
 */
export function evaluateAgentTaskAgainstRepoSnapshot(task: WorkdeskAgentTask, snap: LocalRepoWatchSnapshot, now: number = Date.now()): WorkdeskAgentTaskMatch[] {
  if (!task.enabled || !taskNeedsRepoSnapshot(task, snap)) return []

  const matches: WorkdeskAgentTaskMatch[] = []
  const branchPatterns = cleanScopeList(task.branchFilter)
  const pathPatterns = cleanScopeList(task.pathFilter)
  const baseDetailsUrl = `/worktree?repo=${encodeURIComponent(snap.repoPath)}`

  // 1. Evaluate working tree dirty files against pathFilter + currentBranch
  if (snap.dirtyPaths.length > 0) {
    const branchOk = branchPatterns.length === 0 || wildcardMatch(snap.currentBranch, branchPatterns)
    if (branchOk && pathPatterns.length > 0) {
      const hitPaths = snap.dirtyPaths.filter((p) => wildcardMatch(p, pathPatterns))
      if (hitPaths.length > 0) {
        matches.push({
          matchedAt: now,
          repoKey: snap.repoKey,
          repoAlias: snap.repoAlias,
          branch: snap.currentBranch,
          paths: hitPaths.slice(0, 12),
          severity: 'warning',
          summary: `${snap.currentBranch}: 工作区改动命中 ${hitPaths.slice(0, 3).join(', ')}${hitPaths.length > 3 ? ` (+${hitPaths.length - 3})` : ''}`,
          detailsUrl: baseDetailsUrl,
        })
      }
    }
  }

  // 2. Evaluate unpushed commits ahead of upstream against pathFilter + branchFilter
  for (const [branchName, files] of Object.entries(snap.unpushedByBranch)) {
    const branchOk = branchPatterns.length === 0 || wildcardMatch(branchName, branchPatterns)
    if (!branchOk || files.length === 0) continue
    if (pathPatterns.length > 0) {
      const hitPaths = files.filter((p) => wildcardMatch(p, pathPatterns))
      if (hitPaths.length > 0) {
        matches.push({
          matchedAt: now,
          repoKey: snap.repoKey,
          repoAlias: snap.repoAlias,
          branch: branchName,
          paths: hitPaths.slice(0, 12),
          severity: 'warning',
          summary: `${branchName}: 待推送提交命中 ${hitPaths.slice(0, 3).join(', ')}${hitPaths.length > 3 ? ` (+${hitPaths.length - 3})` : ''}`,
          detailsUrl: `/git?repo=${encodeURIComponent(snap.repoPath)}`,
        })
      }
    }
  }

  // 3. Evaluate branch readiness / drift rules when branchFilter is configured (and no pathFilter already captured it)
  if (branchPatterns.length > 0 && pathPatterns.length === 0) {
    for (const b of snap.branches) {
      if (!wildcardMatch(b.name, branchPatterns)) continue
      const isCurrentDirty = b.name === snap.currentBranch && snap.dirtyPaths.length > 0
      if (b.ahead === 0 && b.behind === 0 && !b.gone && !isCurrentDirty) continue
      const flags: string[] = []
      if (b.ahead > 0) flags.push(`+${b.ahead} ahead`)
      if (b.behind > 0) flags.push(`-${b.behind} behind`)
      if (b.gone) flags.push('upstream gone')
      if (isCurrentDirty) flags.push(`${snap.dirtyPaths.length} dirty`)
      matches.push({
        matchedAt: now,
        repoKey: snap.repoKey,
        repoAlias: snap.repoAlias,
        branch: b.name,
        ...(isCurrentDirty ? { paths: snap.dirtyPaths.slice(0, 12) } : {}),
        severity: b.behind > 0 || b.gone ? 'warning' : 'info',
        summary: `${b.name}: ${flags.join(', ')}`,
        detailsUrl: `/git?repo=${encodeURIComponent(snap.repoPath)}`,
      })
    }
  }

  // 4. General workspace activity if task has neither branchFilter nor pathFilter (e.g. generic custom review Skill)
  if (branchPatterns.length === 0 && pathPatterns.length === 0) {
    if (snap.dirtyPaths.length > 0) {
      matches.push({
        matchedAt: now,
        repoKey: snap.repoKey,
        repoAlias: snap.repoAlias,
        branch: snap.currentBranch,
        paths: snap.dirtyPaths.slice(0, 12),
        severity: 'warning',
        summary: `${snap.currentBranch}: 工作区存在 ${snap.dirtyPaths.length} 项未提交改动`,
        detailsUrl: baseDetailsUrl,
      })
    } else if (snap.branches.some((b) => b.ahead > 0)) {
      const aheadBranch = snap.branches.find((b) => b.ahead > 0)!
      matches.push({
        matchedAt: now,
        repoKey: snap.repoKey,
        repoAlias: snap.repoAlias,
        branch: aheadBranch.name,
        severity: 'info',
        summary: `${aheadBranch.name}: 有 ${aheadBranch.ahead} 个未推送提交`,
        detailsUrl: `/git?repo=${encodeURIComponent(snap.repoPath)}`,
      })
    }
  }

  // 5. macOS case-sensitivity warnings if branch matches
  if (snap.caseIssueSummaries.length > 0 && (branchPatterns.length === 0 || wildcardMatch(snap.currentBranch, branchPatterns))) {
    matches.push({
      matchedAt: now,
      repoKey: snap.repoKey,
      repoAlias: snap.repoAlias,
      branch: snap.currentBranch,
      severity: 'warning',
      summary: `${snap.currentBranch}: ${snap.caseIssueSummaries[0]}`,
      detailsUrl: baseDetailsUrl,
    })
  }

  return matches
}

function collectDeltaAndStoreMatches(task: WorkdeskAgentTask, store: WorkdeskStoreData | null, snapshotId?: string, baseDir?: string): WorkdeskAgentTaskMatch[] {
  const matches: WorkdeskAgentTaskMatch[] = []
  if (snapshotId) {
    const bundle = readStagedDeltaBundle(snapshotId, baseDir)
    matches.push(...evaluateAgentTaskAgainstDelta(task, bundle?.skeleton || null, store, bundle))
    return matches
  }

  const bundles = listLatestStagedDeltaBundles(baseDir)
  if (bundles.length > 0) {
    for (const bundle of bundles) {
      matches.push(...evaluateAgentTaskAgainstDelta(task, bundle.skeleton, null, bundle))
    }
  }
  matches.push(...evaluateAgentTaskAgainstDelta(task, null, store))
  return matches
}

async function resolveTargetLocalProjects(taskList: WorkdeskAgentTask[], explicitProjects?: GitProjectView[]): Promise<LocalRepoWatchSnapshot[]> {
  const projects = explicitProjects || listGitProjects()
  const localProjects = projects.filter((p) => p.local && Boolean(p.localPath))
  const relevant = localProjects.filter((proj) =>
    taskList.some((task) => {
      if (!task.enabled) return false
      const repoPatterns = cleanScopeList(task.repoFilter)
      if (repoPatterns.length === 0 || repoPatterns.includes('*')) return true
      return wildcardMatch(proj.label || proj.name, repoPatterns) || wildcardMatch(proj.id, repoPatterns) || wildcardMatch(proj.localPath, repoPatterns)
    })
  )
  const rawSnapshots = await mapPool(relevant, DEFAULT_CONCURRENCY, probeLocalRepoForSkillWatch)
  return rawSnapshots.filter((s): s is LocalRepoWatchSnapshot => s !== null)
}

/**
 * Runs a single Workdesk Skill Watch task across ALL matching local repositories,
 * all staged delta snapshots, and persisted Workdesk findings, then stores `lastResults`.
 */
export async function runServerAgentWorkdeskTaskWithLiveScan(
  taskId: string,
  options?: { snapshotId?: string; baseDir?: string; projects?: GitProjectView[] }
): Promise<{ ok: true; task: WorkdeskAgentTask; matches: WorkdeskAgentTaskMatch[] } | { ok: false; error: string }> {
  const tasks = listServerAgentTasks(options?.baseDir)
  const task = tasks.find((t) => t.id === taskId)
  if (!task) {
    return { ok: false, error: `Agent Workdesk task "${taskId}" was not found.` }
  }

  const store = readServerWorkdeskStore(options?.baseDir)
  const [snapshots, baselineMatches] = await Promise.all([
    resolveTargetLocalProjects([task], options?.projects),
    Promise.resolve(collectDeltaAndStoreMatches(task, store, options?.snapshotId, options?.baseDir)),
  ])

  const liveMatches: WorkdeskAgentTaskMatch[] = []
  for (const snap of snapshots) {
    liveMatches.push(...evaluateAgentTaskAgainstRepoSnapshot(task, snap))
  }

  const merged = dedupeWorkdeskAgentMatches([...liveMatches, ...baselineMatches])
  const now = Date.now()
  const updatedRes = updateServerAgentTask(task.id, { lastRunAt: now, lastResults: merged }, options?.baseDir)
  if (!updatedRes.ok) return updatedRes
  return { ok: true, task: updatedRes.task, matches: merged }
}

/**
 * Probes matching local repositories ONCE and evaluates all enabled Workdesk Skill Watch tasks together.
 */
export async function runAllEnabledServerWorkdeskTasksLive(options?: { baseDir?: string; projects?: GitProjectView[] }): Promise<{ tasks: WorkdeskAgentTask[] }> {
  const tasks = listServerAgentTasks(options?.baseDir)
  const enabledTasks = tasks.filter((t) => t.enabled)
  if (enabledTasks.length === 0) {
    return { tasks }
  }

  const store = readServerWorkdeskStore(options?.baseDir)
  const snapshots = await resolveTargetLocalProjects(enabledTasks, options?.projects)
  const now = Date.now()

  for (const task of enabledTasks) {
    const baselineMatches = collectDeltaAndStoreMatches(task, store, undefined, options?.baseDir)
    const liveMatches: WorkdeskAgentTaskMatch[] = []
    for (const snap of snapshots) {
      liveMatches.push(...evaluateAgentTaskAgainstRepoSnapshot(task, snap, now))
    }
    const merged = dedupeWorkdeskAgentMatches([...liveMatches, ...baselineMatches])
    updateServerAgentTask(task.id, { lastRunAt: now, lastResults: merged }, options?.baseDir)
  }

  return { tasks: listServerAgentTasks(options?.baseDir) }
}
