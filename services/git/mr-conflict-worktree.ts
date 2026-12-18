import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { appendCommitAttributionTrailers } from '@/lib/git/commit-attribution'
import type { MrCustomCheckRule, MrStageCheckReport } from '@/lib/git/mr-check-events'
import { type UpsertMergeRequestResult, upsertPlatformMergeRequest } from '@/lib/git/platform-api'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { resolveMainWorktreePath } from '@/services/git/discover'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { isConfigurationFilePath, resolveBranchComparisonRefs, resolvePrimaryRemoteAndToken } from '@/services/git/mr-branch-inspector'
import { runMrLifecycleStageChecks } from '@/services/git/mr-check-runner'
import { resolveGitRepo } from '@/services/git/read'
import { withLocalRepoWriteLock } from '@/services/git/repo-lock'
import { analyzeUpstreamDiffSignals, WATCH_DIFF_EXCLUDES } from '@/services/git/watch-context-collectors'

const execFileAsync = promisify(execFile)

interface ConflictWorktreeSession {
  sessionId: string
  mainRepoPath: string
  worktreePath: string
  remoteName: string
  remoteUrl: string
  sourceBranch: string
  targetBranch: string
  mergeBranch: string
  sourceTipSha: string
  expectedTargetTipSha: string
  mergeBaseSha: string
  conflictFiles: string[]
  sourceChangedFiles: string[]
  declaredAdaptationFiles: Set<string>
  createdAt: number
}

const activeConflictSessions = new Map<string, ConflictWorktreeSession>()

async function runGit(repo: string, args: string[], timeout = 25_000): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repo, '-c', 'core.quotePath=false', ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    encoding: 'utf8',
  })
  return stdout
}

function parseConflictPathsFromMergeTree(output: string): string[] {
  if (/unknown option|usage: git merge-tree/i.test(output)) return []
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

export function buildConflictMergeBranchBaseName(sourceBranch: string, targetBranch: string): string {
  const cleanSrc = sourceBranch.trim().replace(/^refs\/heads\//, '')
  const cleanTgt = targetBranch
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')

  const ticketMatch = /^(?:feature|feat|fix|bugfix|hotfix|merge)\/([A-Za-z]+-\d+)\/(.+)$/i.exec(cleanSrc)
  if (ticketMatch) {
    const ticket = ticketMatch[1]
    const desc = ticketMatch[2].replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '')
    return `merge/${ticket}/${desc}-into-${cleanTgt}`
  }

  const slugSrc = cleanSrc
    .replace(/^(?:feature|feat|fix|bugfix|hotfix|new|chore)\//i, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')

  return `merge/${slugSrc || 'branch'}-into-${cleanTgt || 'target'}`
}

async function allocateUniqueMergeBranchName(mainRepo: string, remoteName: string, requestedBase: string): Promise<string> {
  for (let attempt = 1; attempt <= 20; attempt++) {
    const candidate = attempt === 1 ? requestedBase : `${requestedBase}-r${attempt}`
    const localExists = (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/heads/${candidate}`]).catch(() => '')).trim()
    const remoteExists = (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remoteName}/${candidate}`]).catch(() => '')).trim()
    if (!localExists && !remoteExists) return candidate
  }
  return `${requestedBase}-${Date.now().toString(36)}`
}

export async function preflightQuickMrPipeline(params: {
  repo?: string
  remoteUrl?: string
  sourceBranch: string
  targetBranch: string
  pushSource?: boolean
  extraRules?: MrCustomCheckRule[]
}): Promise<Record<string, unknown>> {
  const callerPath = await resolveGitRepo(params.repo)
  const mainRepo = resolveMainWorktreePath(callerPath) || callerPath
  const remoteCtx = await resolvePrimaryRemoteAndToken(mainRepo, params.remoteUrl)
  const cleanSource = params.sourceBranch.trim().replace(/^refs\/heads\//, '')
  const cleanTarget = params.targetBranch
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(new RegExp(`^${remoteCtx.remoteName}/`), '')

  if (!cleanSource || !cleanTarget) {
    throw new Error('Both sourceBranch and targetBranch are required')
  }
  if (cleanSource === cleanTarget) {
    throw new Error('Source branch and target branch cannot be identical')
  }

  // Stage 1: before_sync event hooks
  const stage1: MrStageCheckReport = await runMrLifecycleStageChecks({
    stage: 'before_sync',
    repoPath: callerPath,
    remoteName: remoteCtx.remoteName,
    sourceBranch: cleanSource,
    targetBranch: cleanTarget,
    extraRules: params.extraRules,
  })

  if (stage1.blocked) {
    return {
      ok: false,
      blockedStage: 'before_sync',
      sourceBranch: cleanSource,
      targetBranch: cleanTarget,
      checkReports: [stage1],
    }
  }

  let pushedSource = false
  let hasConfiguredRemote = false
  if (remoteCtx.remoteUrl) {
    hasConfiguredRemote = true
    await runGit(mainRepo, ['fetch', '--no-tags', remoteCtx.remoteName, cleanTarget], 30_000).catch(() => '')
    await runGit(mainRepo, ['fetch', '--no-tags', remoteCtx.remoteName, cleanSource], 30_000).catch(() => '')

    if (params.pushSource !== false) {
      const localSrcSha = (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/heads/${cleanSource}`]).catch(() => '')).trim()
      const remoteSrcSha = (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remoteCtx.remoteName}/${cleanSource}`]).catch(() => '')).trim()
      if (localSrcSha && localSrcSha !== remoteSrcSha) {
        await withLocalRepoWriteLock(mainRepo, async () => {
          await runGit(mainRepo, ['push', '-u', remoteCtx.remoteName, `refs/heads/${cleanSource}:refs/heads/${cleanSource}`], 45_000)
        })
        pushedSource = true
      }
    }
  }

  const refs = await resolveBranchComparisonRefs(mainRepo, remoteCtx.remoteName, cleanSource, cleanTarget)

  const [mergeTreeOut, sourceFilesOut, targetDiffRaw, mergeCommitsOut] = await Promise.all([
    runGit(mainRepo, ['merge-tree', '--write-tree', refs.targetTipSha, refs.sourceTipSha]).catch((err: unknown) => {
      const e = err as { stdout?: string; stderr?: string }
      return `${e?.stdout || ''}\n${e?.stderr || ''}`
    }),
    runGit(mainRepo, ['diff', '--name-only', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => ''),
    runGit(mainRepo, ['diff', '--unified=0', '--no-ext-diff', `${refs.mergeBaseSha}..${refs.targetTipSha}`, '--', '.', ...WATCH_DIFF_EXCLUDES]).catch(() => ''),
    runGit(mainRepo, ['log', '--merges', '-n', '15', '--format=%h%x1f%s%x1e', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => ''),
  ])

  const conflictFiles = parseConflictPathsFromMergeTree(mergeTreeOut)
  const sourceChangedFiles = sourceFilesOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  const configFiles = sourceChangedFiles.filter((f) => isConfigurationFilePath(f))
  const removedSymbols = analyzeUpstreamDiffSignals(targetDiffRaw).removedSymbols.slice(0, 15)

  // Merge lineage attribution when conflicts exist
  const lineageBranches: string[] = []
  const mergeLineageCommits = mergeCommitsOut
    .split('\x1e')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [sha = '', subject = ''] = entry.split('\x1f')
      const m = /Merge (?:remote-tracking )?branch '([^']+)'/i.exec(subject)
      if (m?.[1]) lineageBranches.push(m[1])
      return { shortSha: sha.trim(), subject: redactSensitiveContentForAi(subject.trim()), mergedBranch: m?.[1] }
    })

  // Stage 2: after_premerge event hooks
  const stage2: MrStageCheckReport = await runMrLifecycleStageChecks({
    stage: 'after_premerge',
    repoPath: mainRepo,
    remoteName: remoteCtx.remoteName,
    sourceBranch: cleanSource,
    targetBranch: cleanTarget,
    sourceRef: refs.sourceTipSha,
    targetRef: refs.targetTipSha,
    premergeSummary: {
      conflictFiles,
      removedSymbols,
      configFiles,
      lineageBranches,
    },
    extraRules: params.extraRules,
  })

  return {
    ok: !stage2.blocked,
    blockedStage: stage2.blocked ? 'after_premerge' : null,
    hasConfiguredRemote,
    remoteName: remoteCtx.remoteName,
    platformAuthenticated: Boolean(remoteCtx.token),
    provider: remoteCtx.provider || null,
    sourceBranch: cleanSource,
    targetBranch: cleanTarget,
    sourceTipSha: refs.sourceTipSha,
    targetTipSha: refs.targetTipSha,
    mergeBaseSha: refs.mergeBaseSha,
    pushedSource,
    hasConflicts: conflictFiles.length > 0,
    conflictFiles,
    suggestedMergeBranch: conflictFiles.length > 0 ? buildConflictMergeBranchBaseName(cleanSource, cleanTarget) : null,
    mergeLineageCommits,
    upstreamRemovedSymbols: removedSymbols,
    configFiles,
    checkReports: [stage1, stage2],
  }
}

async function cleanupConflictWorktreeSession(session: ConflictWorktreeSession, deleteLocalBranch: boolean): Promise<void> {
  activeConflictSessions.delete(session.sessionId)
  await withLocalRepoWriteLock(session.mainRepoPath, async () => {
    if (fs.existsSync(session.worktreePath)) {
      await runGit(session.mainRepoPath, ['worktree', 'remove', '--force', '--', session.worktreePath]).catch(() => {
        fs.rmSync(session.worktreePath, { recursive: true, force: true })
      })
      await runGit(session.mainRepoPath, ['worktree', 'prune']).catch(() => '')
    }
    if (deleteLocalBranch) {
      await runGit(session.mainRepoPath, ['branch', '-D', session.mergeBranch]).catch(() => '')
    }
  })
}

/**
 * Deterministically aborts and cleans up an active isolated conflict worktree session
 * (including deleting its unfinalized local merge/* branch). Safe no-op if already finalized.
 */
export async function abortConflictWorktreeSessionIfActive(sessionId: string): Promise<boolean> {
  const session = activeConflictSessions.get(sessionId)
  if (!session) return false
  await runGit(session.worktreePath, ['merge', '--abort']).catch(() => '')
  await cleanupConflictWorktreeSession(session, true)
  return true
}

export async function prepareConflictMergeWorktree(params: {
  repo?: string
  remoteUrl?: string
  sourceBranch: string
  targetBranch: string
  mergeBranchName?: string
}): Promise<Record<string, unknown>> {
  const callerPath = await resolveGitRepo(params.repo)
  const mainRepo = resolveMainWorktreePath(callerPath) || callerPath
  const remoteCtx = await resolvePrimaryRemoteAndToken(mainRepo, params.remoteUrl)
  const refs = await resolveBranchComparisonRefs(mainRepo, remoteCtx.remoteName, params.sourceBranch, params.targetBranch)

  const baseMergeName = params.mergeBranchName?.trim() || buildConflictMergeBranchBaseName(refs.cleanSource, refs.cleanTarget)
  const mergeBranch = await allocateUniqueMergeBranchName(mainRepo, remoteCtx.remoteName, baseMergeName)
  const sessionId = crypto.randomBytes(6).toString('hex')
  const worktreePath = fs.mkdtempSync(path.join(os.tmpdir(), `yggit-mr-wt-${sessionId}-`))

  await withLocalRepoWriteLock(mainRepo, async () => {
    await runGit(mainRepo, ['worktree', 'add', '-B', mergeBranch, worktreePath, refs.targetTipSha])
  })

  // Start no-commit merge inside isolated temporary worktree
  await runGit(worktreePath, ['-c', 'merge.conflictStyle=diff3', 'merge', '--no-commit', '--no-ff', refs.sourceTipSha]).catch(() => '')

  const unmergedOut = await runGit(worktreePath, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')
  const conflictFiles = unmergedOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)

  const sourceFilesOut = await runGit(mainRepo, ['diff', '--name-only', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => '')
  const sourceChangedFiles = sourceFilesOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)

  const session: ConflictWorktreeSession = {
    sessionId,
    mainRepoPath: mainRepo,
    worktreePath,
    remoteName: remoteCtx.remoteName,
    remoteUrl: remoteCtx.remoteUrl,
    sourceBranch: refs.cleanSource,
    targetBranch: refs.cleanTarget,
    mergeBranch,
    sourceTipSha: refs.sourceTipSha,
    expectedTargetTipSha: refs.targetTipSha,
    mergeBaseSha: refs.mergeBaseSha,
    conflictFiles,
    sourceChangedFiles,
    declaredAdaptationFiles: new Set<string>(),
    createdAt: Date.now(),
  }

  if (conflictFiles.length === 0) {
    await runGit(worktreePath, ['merge', '--abort']).catch(() => '')
    await cleanupConflictWorktreeSession(session, true)
    return {
      hasConflicts: false,
      message: 'Actual merge in isolated worktree produced zero conflicts. Temporary worktree was cleaned up; proceed with single primary MR/PR.',
    }
  }

  activeConflictSessions.set(sessionId, session)

  const conflictContexts = await Promise.all(
    conflictFiles.slice(0, 20).map(async (file) => {
      const [sourceLog, targetLog] = await Promise.all([
        runGit(mainRepo, ['log', '-n', '5', '--oneline', `${refs.mergeBaseSha}..${refs.sourceTipSha}`, '--', file]).catch(() => ''),
        runGit(mainRepo, ['log', '-n', '5', '--oneline', `${refs.mergeBaseSha}..${refs.targetTipSha}`, '--', file]).catch(() => ''),
      ])
      return {
        file,
        sourceIntentCommits: redactSensitiveContentForAi(sourceLog.trim()),
        targetConcurrentCommits: redactSensitiveContentForAi(targetLog.trim()),
      }
    })
  )

  return {
    hasConflicts: true,
    sessionId,
    mergeBranch,
    sourceBranch: refs.cleanSource,
    targetBranch: refs.cleanTarget,
    conflictFileCount: conflictFiles.length,
    conflictFiles,
    conflictContexts,
  }
}

function resolveJailedSessionPath(session: ConflictWorktreeSession, relativePath: string): { absPath: string; relPath: string } {
  const trimmed = relativePath.trim().replace(/^\/+/, '')
  if (!trimmed || trimmed === '.git' || trimmed.startsWith('.git/') || trimmed.includes('\0')) {
    throw new Error(`Disallowed path inside isolated merge worktree: ${relativePath}`)
  }
  const rootAbs = path.resolve(session.worktreePath)
  const targetAbs = path.resolve(rootAbs, trimmed)
  if (!targetAbs.startsWith(`${rootAbs}${path.sep}`)) {
    throw new Error(`Path escapes isolated merge worktree: ${relativePath}`)
  }
  return { absPath: targetAbs, relPath: path.relative(rootAbs, targetAbs).split(path.sep).join('/') }
}

export async function readConflictWorktreeFile(params: { sessionId: string; filePath: string; offsetLine?: number; maxLines?: number }): Promise<Record<string, unknown>> {
  const session = activeConflictSessions.get(params.sessionId)
  if (!session) throw new Error(`Conflict worktree session not found or already closed: ${params.sessionId}`)
  const { absPath, relPath } = resolveJailedSessionPath(session, params.filePath)
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`File does not exist in conflict worktree: ${relPath}`)
  }
  const raw = fs.readFileSync(absPath, 'utf8')
  const allLines = raw.split(/\r?\n/)
  const offset = typeof params.offsetLine === 'number' && params.offsetLine > 0 ? Math.floor(params.offsetLine) : 0
  const maxLines = typeof params.maxLines === 'number' && params.maxLines > 0 ? Math.min(Math.floor(params.maxLines), 600) : 300
  const windowLines = allLines.slice(offset, offset + maxLines)
  const truncated = offset + windowLines.length < allLines.length

  return {
    sessionId: session.sessionId,
    path: relPath,
    totalLines: allLines.length,
    offsetLine: offset,
    returnedLines: windowLines.length,
    truncated,
    ...(truncated ? { nextOffsetLine: offset + windowLines.length } : {}),
    content: redactSensitiveContentForAi(windowLines.join('\n')),
  }
}

export async function writeConflictWorktreeFile(params: {
  sessionId: string
  filePath: string
  content: string
  isCallChainAdaptation?: boolean
}): Promise<Record<string, unknown>> {
  const session = activeConflictSessions.get(params.sessionId)
  if (!session) throw new Error(`Conflict worktree session not found or already closed: ${params.sessionId}`)
  const { absPath, relPath } = resolveJailedSessionPath(session, params.filePath)

  fs.mkdirSync(path.dirname(absPath), { recursive: true })
  fs.writeFileSync(absPath, params.content, 'utf8')
  if (params.isCallChainAdaptation) {
    session.declaredAdaptationFiles.add(relPath)
  }
  await runGit(session.worktreePath, ['add', '--', relPath])

  const remainingOut = await runGit(session.worktreePath, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')
  const remainingConflictFiles = remainingOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)

  return {
    ok: true,
    sessionId: session.sessionId,
    writtenPath: relPath,
    remainingConflictCount: remainingConflictFiles.length,
    remainingConflictFiles,
  }
}

export async function finalizeConflictMergeWorktree(params: {
  sessionId: string
  commitMessage?: string
  pushMergeBranch?: boolean
  abort?: boolean
  extraRules?: MrCustomCheckRule[]
}): Promise<Record<string, unknown>> {
  const session = activeConflictSessions.get(params.sessionId)
  if (!session) throw new Error(`Conflict worktree session not found or already closed: ${params.sessionId}`)

  if (params.abort) {
    await runGit(session.worktreePath, ['merge', '--abort']).catch(() => '')
    await cleanupConflictWorktreeSession(session, true)
    return { ok: true, aborted: true, sessionId: session.sessionId }
  }

  const allowedFiles = [...new Set([...session.sourceChangedFiles, ...session.conflictFiles, ...session.declaredAdaptationFiles])]
  const stage3 = await runMrLifecycleStageChecks({
    stage: 'after_conflict_resolve',
    repoPath: session.mainRepoPath,
    worktreePath: session.worktreePath,
    remoteName: session.remoteUrl ? session.remoteName : undefined,
    sourceBranch: session.sourceBranch,
    targetBranch: session.targetBranch,
    expectedTargetTipSha: session.remoteUrl ? session.expectedTargetTipSha : undefined,
    allowedMergeChangedFiles: allowedFiles,
    extraRules: params.extraRules,
  })

  if (stage3.blocked) {
    return {
      ok: false,
      blockedStage: 'after_conflict_resolve',
      sessionId: session.sessionId,
      mergeBranch: session.mergeBranch,
      checkReport: stage3,
    }
  }

  const baseMsg = params.commitMessage?.trim() || `chore(merge): resolve conflicts merging ${session.sourceBranch} into ${session.targetBranch}`
  const msg = appendCommitAttributionTrailers(baseMsg, { agentName: 'yggi-specialist', taskRef: session.sessionId })
  let mergeCommitSha = ''
  let pushed = false

  try {
    await runGit(session.worktreePath, ['commit', '-m', msg])
    mergeCommitSha = (await runGit(session.worktreePath, ['rev-parse', 'HEAD'])).trim()
    if (session.remoteUrl && params.pushMergeBranch !== false) {
      await withLocalRepoWriteLock(session.mainRepoPath, async () => {
        await runGit(session.worktreePath, ['push', '-u', session.remoteName, `refs/heads/${session.mergeBranch}:refs/heads/${session.mergeBranch}`], 45_000)
      })
      pushed = true
    }
  } finally {
    await cleanupConflictWorktreeSession(session, false)
  }

  return {
    ok: true,
    sessionId: session.sessionId,
    mergeBranch: session.mergeBranch,
    mergeCommitSha,
    pushed,
    checkReport: stage3,
  }
}

export async function createOrUpdateLocalMergeRequest(params: {
  repo?: string
  remoteUrl?: string
  sourceBranch: string
  targetBranch: string
  title: string
  description?: string
  updateSectionMarkdown?: string
  sourceTipSha?: string
  draft?: boolean
  forceAppend?: boolean
  pushSource?: boolean
}): Promise<{ mr: UpsertMergeRequestResult; checkReport: MrStageCheckReport; pushedSource: boolean }> {
  const callerPath = await resolveGitRepo(params.repo)
  const mainRepo = resolveMainWorktreePath(callerPath) || callerPath
  const remoteCtx = await resolvePrimaryRemoteAndToken(mainRepo, params.remoteUrl)
  if (!remoteCtx.remoteUrl) {
    throw new Error('No GitHub or GitLab remote URL configured on this repository')
  }
  if (!remoteCtx.token) {
    throw new Error('Platform authentication required. Please authorize GitHub/GitLab in Settings -> Authorization Management first.')
  }

  const cleanSource = params.sourceBranch.trim().replace(/^refs\/heads\//, '')
  const cleanTarget = params.targetBranch
    .trim()
    .replace(/^refs\/heads\//, '')
    .replace(new RegExp(`^${remoteCtx.remoteName}/`), '')

  let pushedSource = false
  if (params.pushSource) {
    const localSrcSha = (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/heads/${cleanSource}`]).catch(() => '')).trim()
    const remoteSrcSha = (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remoteCtx.remoteName}/${cleanSource}`]).catch(() => '')).trim()
    if (localSrcSha && localSrcSha !== remoteSrcSha) {
      await withLocalRepoWriteLock(mainRepo, async () => {
        await runGit(mainRepo, ['push', '-u', remoteCtx.remoteName, `refs/heads/${cleanSource}:refs/heads/${cleanSource}`], 45_000)
      })
      pushedSource = true
    }
  }

  const resolvedSourceTipSha =
    params.sourceTipSha ||
    (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/heads/${cleanSource}`]).catch(() => '')).trim() ||
    (await runGit(mainRepo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remoteCtx.remoteName}/${cleanSource}`]).catch(() => '')).trim() ||
    undefined

  const mr = await upsertPlatformMergeRequest({
    remoteUrl: remoteCtx.remoteUrl,
    token: remoteCtx.token,
    sourceBranch: cleanSource,
    targetBranch: cleanTarget,
    title: params.title,
    description: params.description,
    updateSectionMarkdown: params.updateSectionMarkdown,
    sourceTipSha: resolvedSourceTipSha,
    draft: params.draft,
    forceAppend: params.forceAppend,
  })

  const stage4 = await runMrLifecycleStageChecks({
    stage: 'after_mr_created',
    repoPath: mainRepo,
    remoteName: remoteCtx.remoteName,
    sourceBranch: cleanSource,
    targetBranch: cleanTarget,
    createdMrSummary: {
      originalMrUrl: mr.webUrl,
    },
  })

  return { mr, checkReport: stage4, pushedSource }
}
