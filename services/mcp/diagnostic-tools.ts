import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

import { parseGitWorktrees } from '@/lib/git/parse'
import type { GitBranch } from '@/lib/git/types'
import type { YggitDiagnosticToolName } from '@/lib/mcp/diagnostic-schemas'
import { findProtectedPathMatches } from '@/lib/team/repo-manifest'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { checkBranchContainment, getGitUnmergedBranches, getTodayMerges } from '@/services/git/agent-impact'
import { inspectLocalCaseIssues } from '@/services/git/case-sensitivity'
import { canonicalRepoPathKey, resolveMainWorktreePath } from '@/services/git/discover'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { sanitizeRevisionArg } from '@/services/git/merge-perspective'
import { resolveGitRepo } from '@/services/git/read'
import { parsePorcelainDirtyPaths, scanLocalRepoSensitiveFindings } from '@/services/git/sensitive-scan'
import { analyzeUpstreamDiffSignals, collectUpstreamSyncContext, WATCH_DIFF_EXCLUDES } from '@/services/git/watch-context-collectors'
import { readServerWorkdeskStore } from '@/services/git/workdesk-agent-tasks-store'
import { resolveBranchConflictsWithSpecialist, submitMergeRequestViaDomainService } from '@/services/specialist/mr-conflict-specialist'
import { readLocalYggitRepoManifest } from '@/services/team/repo-manifest-reader'
import { searchLocalSiblingRepoContracts } from '@/services/team/workspace-contract-search'

const execFileAsync = promisify(execFile)
const GIT_TIMEOUT_MS = 10_000
const GIT_MAX_BUFFER = 12 * 1024 * 1024

async function runReadOnlyGit(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repoRoot, '-c', 'core.quotePath=false', ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: GIT_MAX_BUFFER,
    timeout: GIT_TIMEOUT_MS,
    encoding: 'utf8',
  })
  return stdout
}

function parseConflictPathsFromMergeTreeOutput(output: string): string[] {
  if (/unknown option|usage: git merge-tree/i.test(output)) {
    return []
  }
  const files = new Set<string>()
  for (const rawLine of output.split(/\r?\n/)) {
    const tabParts = rawLine.split('\t')
    if (tabParts.length >= 2 && /^\d{6}\s/.test(tabParts[0].trim())) {
      files.add(tabParts[1].trim())
    } else if (rawLine.includes('CONFLICT (')) {
      const m = rawLine.match(/\bin ([^\r\n]+)$/)
      if (m?.[1]) files.add(m[1].trim())
    }
  }
  return [...files].filter(Boolean).sort()
}

function extractSymbolIdentifier(removedSymbolEntry: string): string | null {
  const colonIdx = removedSymbolEntry.indexOf(':')
  const code = colonIdx === -1 ? removedSymbolEntry : removedSymbolEntry.slice(colonIdx + 1)
  const m = /\b(?:function|const|let|var|class|type|interface|enum|func|def)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(code)
  return m?.[1] && m[1].length >= 3 ? m[1] : null
}

async function resolveDefaultBranchInfo(mainRepoPath: string, explicitTarget?: string): Promise<{ branchName: string; targetRef: string }> {
  if (explicitTarget?.trim()) {
    const clean = sanitizeRevisionArg(explicitTarget.trim()).replace(/^refs\/heads\//, '')
    const shortName = clean.replace(/^origin\//, '')
    for (const candidate of [clean, `refs/remotes/origin/${shortName}`, `refs/heads/${shortName}`]) {
      const ok = (await runReadOnlyGit(mainRepoPath, ['rev-parse', '--verify', '--quiet', candidate]).catch(() => '')).trim()
      if (ok) return { branchName: shortName, targetRef: candidate }
    }
    throw new Error(`Target branch not found: ${explicitTarget}`)
  }

  const originHead = (await runReadOnlyGit(mainRepoPath, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).catch(() => '')).trim()
  if (originHead.startsWith('refs/remotes/origin/')) {
    const branchName = originHead.slice('refs/remotes/origin/'.length)
    return { branchName, targetRef: originHead }
  }

  for (const name of ['main', 'master', 'trunk', 'develop']) {
    for (const ref of [`refs/remotes/origin/${name}`, `refs/heads/${name}`]) {
      const ok = (await runReadOnlyGit(mainRepoPath, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '')).trim()
      if (ok) return { branchName: name, targetRef: ref }
    }
  }

  const current = (await runReadOnlyGit(mainRepoPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD')).trim()
  return { branchName: current || 'main', targetRef: 'HEAD' }
}

interface ResolvedWorktreeContext {
  callerPath: string
  callerKey: string
  mainRepoPath: string
  mainRepoKey: string
  callerBranch: string
  callerHead: string
  defaultBranch: string
  defaultTargetRef: string
  worktrees: Array<{
    path: string
    key: string
    branch: string
    head: string
    detached: boolean
  }>
}

async function resolveWorktreeContext(repoPathInput: string, explicitTargetBranch?: string): Promise<ResolvedWorktreeContext> {
  if (!repoPathInput?.trim()) {
    throw new Error('repoPath is required')
  }
  const callerPath = await resolveGitRepo(repoPathInput.trim())
  const callerKey = canonicalRepoPathKey(callerPath)
  const mainRepoPath = resolveMainWorktreePath(callerPath) || callerPath
  const mainRepoKey = canonicalRepoPathKey(mainRepoPath)

  const [worktreeRaw, callerBranchRaw, callerHeadRaw, defaultInfo] = await Promise.all([
    runReadOnlyGit(mainRepoPath, ['worktree', 'list', '--porcelain']).catch(() => ''),
    runReadOnlyGit(callerPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD'),
    runReadOnlyGit(callerPath, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => ''),
    resolveDefaultBranchInfo(mainRepoPath, explicitTargetBranch),
  ])

  const parsed = parseGitWorktrees(worktreeRaw).filter((wt) => !wt.bare && !wt.prunable)
  const worktrees =
    parsed.length > 0
      ? parsed.map((wt) => ({
          path: wt.path,
          key: canonicalRepoPathKey(wt.path),
          branch: wt.branch ? wt.branch.replace(/^refs\/heads\//, '') : 'HEAD',
          head: wt.head || '',
          detached: Boolean(wt.detached),
        }))
      : [
          {
            path: callerPath,
            key: callerKey,
            branch: callerBranchRaw.trim() || 'HEAD',
            head: callerHeadRaw.trim(),
            detached: callerBranchRaw.trim() === 'HEAD',
          },
        ]

  return {
    callerPath,
    callerKey,
    mainRepoPath,
    mainRepoKey,
    callerBranch: callerBranchRaw.trim() || 'HEAD',
    callerHead: callerHeadRaw.trim(),
    defaultBranch: defaultInfo.branchName,
    defaultTargetRef: defaultInfo.targetRef,
    worktrees,
  }
}

async function collectWorktreeChangedFiles(
  worktreePath: string,
  headRef: string,
  defaultTargetRef: string
): Promise<{
  dirtyFiles: string[]
  committedFiles: string[]
  allTouchedFiles: string[]
  lastSubject: string
}> {
  const [porcelain, lastSubjectRaw, mergeBaseRaw] = await Promise.all([
    runReadOnlyGit(worktreePath, ['status', '--porcelain', '-uall']).catch(() => ''),
    headRef ? runReadOnlyGit(worktreePath, ['log', '-n', '1', '--format=%s', headRef]).catch(() => '') : Promise.resolve(''),
    headRef && defaultTargetRef ? runReadOnlyGit(worktreePath, ['merge-base', headRef, defaultTargetRef]).catch(() => '') : Promise.resolve(''),
  ])
  const { dirtyPaths } = parsePorcelainDirtyPaths(porcelain)
  const mergeBase = mergeBaseRaw.trim()
  let committedFiles: string[] = []
  if (mergeBase && headRef && mergeBase !== headRef) {
    const namesOut = await runReadOnlyGit(worktreePath, ['diff', '--name-only', `${mergeBase}..${headRef}`]).catch(() => '')
    committedFiles = namesOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  }
  const allTouchedFiles = [...new Set([...dirtyPaths, ...committedFiles])].sort()
  return {
    dirtyFiles: dirtyPaths.sort(),
    committedFiles: committedFiles.sort(),
    allTouchedFiles,
    lastSubject: redactSensitiveContentForAi(lastSubjectRaw.trim()),
  }
}

export async function getPeerActivity(params: { repoPath: string; includeUnmergedBranches?: boolean }): Promise<Record<string, unknown>> {
  const ctx = await resolveWorktreeContext(params.repoPath)
  const callerFiles = await collectWorktreeChangedFiles(ctx.callerPath, ctx.callerHead, ctx.defaultTargetRef)
  const callerSet = new Set(callerFiles.allTouchedFiles)

  const siblingWorktrees = await Promise.all(
    ctx.worktrees
      .filter((wt) => wt.key !== ctx.callerKey)
      .map(async (wt) => {
        const snap = await collectWorktreeChangedFiles(wt.path, wt.head, ctx.defaultTargetRef)
        const overlappingFiles = snap.allTouchedFiles.filter((file) => callerSet.has(file))
        return {
          worktreeName: path.basename(wt.path),
          worktreePath: wt.path,
          branch: wt.branch,
          headShort: wt.head.slice(0, 8),
          detached: wt.detached,
          lastCommitSubject: snap.lastSubject,
          dirtyFileCount: snap.dirtyFiles.length,
          dirtyFiles: snap.dirtyFiles.slice(0, 50),
          committedFileCount: snap.committedFiles.length,
          committedFiles: snap.committedFiles.slice(0, 50),
          overlappingFiles,
          hasOverlap: overlappingFiles.length > 0,
        }
      })
  )

  let otherUnmergedBranches: Array<Record<string, unknown>> = []
  if (params.includeUnmergedBranches !== false) {
    const checkedOutBranches = new Set(ctx.worktrees.map((wt) => wt.branch))
    const unmerged = await getGitUnmergedBranches({ repo: ctx.mainRepoPath, targetBranch: ctx.defaultBranch, includeRemote: false }).catch(() => null)
    if (unmerged?.unmergedBranches) {
      const candidates = unmerged.unmergedBranches.filter((b) => !b.isRemote && !checkedOutBranches.has(b.name)).slice(0, 12)
      otherUnmergedBranches = await Promise.all(
        candidates.map(async (b) => {
          const ref = `refs/heads/${b.name}`
          const mb = (await runReadOnlyGit(ctx.mainRepoPath, ['merge-base', ref, ctx.defaultTargetRef]).catch(() => '')).trim()
          const namesOut = mb ? await runReadOnlyGit(ctx.mainRepoPath, ['diff', '--name-only', `${mb}..${ref}`]).catch(() => '') : ''
          const files = namesOut
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
          const overlappingFiles = files.filter((f) => callerSet.has(f))
          return {
            branch: b.name,
            aheadCount: b.unmergedCommitsCount,
            lastAuthor: b.latestCommit?.author ?? '',
            lastCommitDate: b.latestCommit?.date ?? '',
            changedFileCount: files.length,
            overlappingFiles,
            hasOverlap: overlappingFiles.length > 0,
          }
        })
      )
    }
  }

  return {
    repository: path.basename(ctx.mainRepoPath),
    defaultBranch: ctx.defaultBranch,
    caller: {
      worktreePath: ctx.callerPath,
      branch: ctx.callerBranch,
      headShort: ctx.callerHead.slice(0, 8),
      dirtyFileCount: callerFiles.dirtyFiles.length,
      dirtyFiles: callerFiles.dirtyFiles.slice(0, 60),
      committedFileCount: callerFiles.committedFiles.length,
      committedFiles: callerFiles.committedFiles.slice(0, 60),
    },
    siblingWorktrees,
    otherUnmergedBranches,
    overlappingWorktreeCount: siblingWorktrees.filter((w) => w.hasOverlap).length,
  }
}

export async function predictConflicts(params: { repoPath: string; targetBranch?: string; checkPeerWorktrees?: boolean }): Promise<Record<string, unknown>> {
  const ctx = await resolveWorktreeContext(params.repoPath, params.targetBranch)
  const callerFiles = await collectWorktreeChangedFiles(ctx.callerPath, ctx.callerHead, ctx.defaultTargetRef)
  const callerSet = new Set(callerFiles.allTouchedFiles)
  const dirtyDiffRaw =
    callerFiles.dirtyFiles.length > 0
      ? await runReadOnlyGit(ctx.callerPath, ['diff', '--unified=1', '--no-ext-diff', 'HEAD', '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(() => '')
      : ''

  const upstreamCtx = await collectUpstreamSyncContext(ctx.callerPath, ctx.callerBranch, ctx.defaultBranch, callerFiles.dirtyFiles, dirtyDiffRaw, runReadOnlyGit)

  let fallbackAheadCount = 0
  if (!upstreamCtx && ctx.callerHead && ctx.defaultTargetRef) {
    const rawCount = await runReadOnlyGit(ctx.callerPath, ['rev-list', '--count', `${ctx.defaultTargetRef}..${ctx.callerHead}`]).catch(() => '0')
    fallbackAheadCount = Number.parseInt(rawCount.trim(), 10) || 0
  }

  const callerBranchDiffRaw =
    ctx.callerHead && ctx.defaultTargetRef
      ? await runReadOnlyGit(ctx.callerPath, ['diff', '--unified=0', '--no-ext-diff', `${ctx.defaultTargetRef}...${ctx.callerHead}`, '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(
          () => ''
        )
      : ''
  const combinedCallerDiff = `${callerBranchDiffRaw}\n${dirtyDiffRaw}`

  const trunkPrediction = upstreamCtx
    ? {
        targetRef: upstreamCtx.targetRef,
        aheadCount: upstreamCtx.aheadCount,
        behindCount: upstreamCtx.behindCount,
        hasPredictedConflicts: upstreamCtx.predictedConflictFiles.length > 0,
        predictedConflictFiles: upstreamCtx.predictedConflictFiles,
        overlappingFiles: upstreamCtx.overlappingFiles,
        upstreamRemovedSymbols: upstreamCtx.upstreamRemovedSymbols,
        removedDependencies: upstreamCtx.removedDependencies,
        localAddedImportsOrDeps: upstreamCtx.localAddedImportsOrDeps,
        recentTrunkCommits: upstreamCtx.recentCommits.slice(0, 12),
      }
    : {
        targetRef: ctx.defaultTargetRef,
        aheadCount: fallbackAheadCount,
        behindCount: 0,
        hasPredictedConflicts: false,
        predictedConflictFiles: [],
        overlappingFiles: [],
        upstreamRemovedSymbols: [],
        removedDependencies: [],
        localAddedImportsOrDeps: [],
        recentTrunkCommits: [],
      }

  const peerPredictions: Array<Record<string, unknown>> = []
  if (params.checkPeerWorktrees !== false && ctx.callerHead) {
    for (const wt of ctx.worktrees) {
      if (wt.key === ctx.callerKey || !wt.head || wt.head === ctx.callerHead) continue
      const peerSnap = await collectWorktreeChangedFiles(wt.path, wt.head, ctx.defaultTargetRef)
      const overlappingFiles = peerSnap.allTouchedFiles.filter((f) => callerSet.has(f))

      let predictedConflictFiles: string[] = []
      let peerRemovedSymbols: string[] = []
      const mergeBase = (await runReadOnlyGit(ctx.mainRepoPath, ['merge-base', ctx.callerHead, wt.head]).catch(() => '')).trim()

      if (overlappingFiles.length > 0 || (mergeBase && mergeBase !== wt.head)) {
        if (overlappingFiles.length > 0 && mergeBase) {
          const mtOut = await runReadOnlyGit(ctx.mainRepoPath, ['merge-tree', '--write-tree', ctx.callerHead, wt.head]).catch((err: unknown) => {
            const e = err as { stdout?: string; stderr?: string }
            return `${e?.stdout || ''}\n${e?.stderr || ''}`
          })
          predictedConflictFiles = parseConflictPathsFromMergeTreeOutput(mtOut)
        }
        if (mergeBase && mergeBase !== wt.head && combinedCallerDiff.trim()) {
          const peerDiff = await runReadOnlyGit(ctx.mainRepoPath, ['diff', '--unified=0', '--no-ext-diff', `${mergeBase}..${wt.head}`, '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(
            () => ''
          )
          peerRemovedSymbols = analyzeUpstreamDiffSignals(peerDiff)
            .removedSymbols.filter((entry) => {
              const filePart = entry.split(':')[0]?.trim() || ''
              if (filePart && callerSet.has(filePart)) return true
              const ident = extractSymbolIdentifier(entry)
              return Boolean(ident && combinedCallerDiff.includes(ident))
            })
            .slice(0, 15)
        }
      }

      if (overlappingFiles.length > 0 || predictedConflictFiles.length > 0 || peerRemovedSymbols.length > 0) {
        peerPredictions.push({
          worktreeName: path.basename(wt.path),
          branch: wt.branch,
          headShort: wt.head.slice(0, 8),
          overlappingFiles,
          hasPredictedConflicts: predictedConflictFiles.length > 0,
          predictedConflictFiles,
          peerRemovedSymbols,
        })
      }
    }
  }

  return {
    callerBranch: ctx.callerBranch,
    defaultBranch: ctx.defaultBranch,
    trunk: trunkPrediction,
    peers: peerPredictions,
    hasAnyConflictRisk: trunkPrediction.hasPredictedConflicts || peerPredictions.some((p) => Boolean(p.hasPredictedConflicts)),
  }
}

async function listSimpleBranchesForSensitiveScan(repoPath: string): Promise<Pick<GitBranch, 'name' | 'upstream' | 'ahead'>[]> {
  const out = await runReadOnlyGit(repoPath, ['for-each-ref', '--format=%(refname:short)%09%(upstream:short)%09%(upstream:track)', 'refs/heads']).catch(() => '')
  const branches: Pick<GitBranch, 'name' | 'upstream' | 'ahead'>[] = []
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [name = '', upstream = '', track = ''] = line.split('\t')
    const aheadMatch = /ahead (\d+)/.exec(track)
    branches.push({
      name: name.trim(),
      upstream: upstream.trim(),
      ahead: aheadMatch ? Number.parseInt(aheadMatch[1], 10) : 0,
    })
  }
  return branches
}

export async function getRepoDiagnostics(params: { repoPath: string }): Promise<Record<string, unknown>> {
  const ctx = await resolveWorktreeContext(params.repoPath)
  const branches = await listSimpleBranchesForSensitiveScan(ctx.callerPath)

  const [sensitiveRes, caseAudit, containmentRes] = await Promise.all([
    scanLocalRepoSensitiveFindings(ctx.callerPath, ctx.callerBranch, branches).catch(() => ({
      findings: [],
      dirtyPaths: [],
      untrackedPaths: [],
      unpushedByBranch: {},
    })),
    inspectLocalCaseIssues(ctx.callerPath).catch(() => ({ coreIgnoreCase: false, issues: [] })),
    ctx.callerBranch && ctx.callerBranch !== 'HEAD' && ctx.callerBranch !== ctx.defaultBranch
      ? checkBranchContainment({ repo: ctx.callerPath, sourceBranch: ctx.callerBranch, targetBranch: ctx.defaultBranch }).catch(() => null)
      : Promise.resolve(null),
  ])

  const repoNameLower = path.basename(ctx.mainRepoPath).toLowerCase()
  const store = readServerWorkdeskStore()
  const allWorkdeskItems =
    Array.isArray(store?.items) && store.items.length > 0
      ? store.items
      : Array.isArray(store?.findings) && store.findings.length > 0
        ? Object.values(clusterFindingsToCards(store.findings).items)
        : []

  const workdeskItems = allWorkdeskItems
    .filter((item) => {
      const idMatch = item.repoId && (item.repoId.includes(ctx.mainRepoKey) || item.repoId.toLowerCase().includes(repoNameLower))
      const aliasMatch = item.repoAlias && item.repoAlias.toLowerCase() === repoNameLower
      return Boolean(idMatch || aliasMatch)
    })
    .slice(0, 25)
    .map((item) => ({
      cardId: item.cardId,
      name: item.name,
      state: item.state,
      summary: redactSensitiveContentForAi(item.summary || ''),
    }))

  const repoManifest = readLocalYggitRepoManifest(ctx.mainRepoPath) || readLocalYggitRepoManifest(ctx.callerPath)
  const protectedPathTouches = findProtectedPathMatches([...sensitiveRes.dirtyPaths, ...sensitiveRes.untrackedPaths], repoManifest?.protectedPaths)

  return {
    repository: path.basename(ctx.mainRepoPath),
    worktreePath: ctx.callerPath,
    branch: ctx.callerBranch,
    defaultBranch: ctx.defaultBranch,
    repoManifest,
    protectedPathTouches,
    sensitiveScan: {
      count: sensitiveRes.findings.length,
      findings: sensitiveRes.findings.slice(0, 25).map((f) => ({
        scope: f.scope,
        branch: f.branch,
        filePath: f.filePath,
        commitHash: f.commitHash,
        severity: f.severity,
        reason: redactSensitiveContentForAi(f.reason),
      })),
    },
    caseSensitivity: {
      coreIgnoreCase: caseAudit.coreIgnoreCase,
      issueCount: caseAudit.issues.length,
      issues: caseAudit.issues.slice(0, 25),
    },
    branchContainment: containmentRes
      ? {
          containedInDefault: containmentRes.contained,
          unmergedCommitsCount: containmentRes.unmergedCommitsCount,
          pollutingCommitsCount: containmentRes.pollutingCommitsCount,
          summary: redactSensitiveContentForAi(containmentRes.summary),
        }
      : null,
    workdeskOpenItems: workdeskItems,
  }
}

export async function getRecentMerges(params: { repoPath: string; targetBranch?: string; days?: number }): Promise<Record<string, unknown>> {
  const ctx = await resolveWorktreeContext(params.repoPath, params.targetBranch)
  const clampedDays = typeof params.days === 'number' && Number.isFinite(params.days) ? Math.max(1, Math.min(30, Math.floor(params.days))) : 7

  const [mergesRes, revertsRaw] = await Promise.all([
    getTodayMerges({ repo: ctx.mainRepoPath, targetBranch: ctx.defaultBranch, since: `${clampedDays} days ago`, maxCount: 30 }).catch(() => null),
    runReadOnlyGit(ctx.mainRepoPath, [
      'log',
      `--since=${clampedDays} days ago`,
      '-n',
      '20',
      '--grep=^Revert ',
      '--format=%h%x1f%an%x1f%ad%x1f%s%x1e',
      '--date=iso-strict',
      ctx.defaultTargetRef,
    ]).catch(() => ''),
  ])

  const recentReverts = revertsRaw
    .split('\x1e')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [shortHash = '', author = '', date = '', subject = ''] = chunk.split('\x1f')
      return {
        shortHash: shortHash.trim(),
        author: author.trim(),
        date: date.trim(),
        subject: redactSensitiveContentForAi(subject.trim()),
      }
    })

  return {
    repository: path.basename(ctx.mainRepoPath),
    targetBranch: ctx.defaultBranch,
    windowDays: clampedDays,
    mergeCount: mergesRes?.totalMerges ?? 0,
    merges: (mergesRes?.merges ?? []).slice(0, 30).map((m) => ({
      shortHash: m.shortHash,
      mergedBranch: m.mergedBranch,
      author: m.author,
      date: m.date,
      subject: redactSensitiveContentForAi(m.subject),
    })),
    revertCount: recentReverts.length,
    recentReverts,
  }
}

export async function dispatchDiagnosticMcpTool(name: YggitDiagnosticToolName, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const repoPath = typeof args.repoPath === 'string' ? args.repoPath : ''
  switch (name) {
    case 'yggit_get_peer_activity':
      return getPeerActivity({
        repoPath,
        includeUnmergedBranches: typeof args.includeUnmergedBranches === 'boolean' ? args.includeUnmergedBranches : undefined,
      })
    case 'yggit_predict_conflicts':
      return predictConflicts({
        repoPath,
        targetBranch: typeof args.targetBranch === 'string' ? args.targetBranch : undefined,
        checkPeerWorktrees: typeof args.checkPeerWorktrees === 'boolean' ? args.checkPeerWorktrees : undefined,
      })
    case 'yggit_get_repo_diagnostics':
      return getRepoDiagnostics({ repoPath })
    case 'yggit_get_recent_merges':
      return getRecentMerges({
        repoPath,
        targetBranch: typeof args.targetBranch === 'string' ? args.targetBranch : undefined,
        days: typeof args.days === 'number' ? args.days : undefined,
      })
    case 'yggit_search_sibling_repo_contracts': {
      const query = typeof args.query === 'string' ? args.query.trim() : ''
      if (!query) throw new Error('`query` is required')
      const hits = await searchLocalSiblingRepoContracts({
        query,
        excludeLocalPath: repoPath || undefined,
        groupFilter: typeof args.groupFilter === 'string' ? args.groupFilter : undefined,
        limitPerRepo: typeof args.limitPerRepo === 'number' ? args.limitPerRepo : 4,
      })
      return { query, totalMatchedRepos: hits.length, hits }
    }
    case 'yggit_resolve_mr_conflicts': {
      const res = await resolveBranchConflictsWithSpecialist({
        repoPath,
        sourceBranch: typeof args.sourceBranch === 'string' ? args.sourceBranch : undefined,
        targetBranch: typeof args.targetBranch === 'string' ? args.targetBranch : undefined,
        remoteUrl: typeof args.remoteUrl === 'string' ? args.remoteUrl : undefined,
        pushMergeBranch: typeof args.pushMergeBranch === 'boolean' ? args.pushMergeBranch : undefined,
        createCompanionMr: typeof args.createCompanionMr === 'boolean' ? args.createCompanionMr : undefined,
        note: typeof args.note === 'string' ? args.note : undefined,
      })
      return res as unknown as Record<string, unknown>
    }
    case 'yggit_submit_mr': {
      const rawMode = typeof args.mode === 'string' ? args.mode : undefined
      const mode = rawMode === 'direct' || rawMode === 'specialist' || rawMode === 'auto' ? rawMode : 'auto'
      const res = await submitMergeRequestViaDomainService({
        repoPath,
        sourceBranch: typeof args.sourceBranch === 'string' ? args.sourceBranch : undefined,
        targetBranch: typeof args.targetBranch === 'string' ? args.targetBranch : undefined,
        remoteUrl: typeof args.remoteUrl === 'string' ? args.remoteUrl : undefined,
        title: typeof args.title === 'string' ? args.title : undefined,
        description: typeof args.description === 'string' ? args.description : undefined,
        note: typeof args.note === 'string' ? args.note : undefined,
        mode,
        autoResolveConflicts: typeof args.autoResolveConflicts === 'boolean' ? args.autoResolveConflicts : undefined,
        draft: typeof args.draft === 'boolean' ? args.draft : undefined,
      })
      return res as unknown as Record<string, unknown>
    }
  }
}
