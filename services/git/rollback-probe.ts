import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type {
  CherryPickQueueCandidate,
  RevertedMergeLossWarning,
  RollbackImpactReport,
  RollbackStrategyAssessment,
  RollbackStrategyDefect,
  RollbackStrategyId,
  SubsequentTouchCommit,
} from '@/lib/git/rollback-types'
import { sanitizeRevisionArg } from '@/services/git/merge-perspective'
import { resolveGitRepo } from '@/services/git/read'

const execFileAsync = promisify(execFile)
const MAX_SUBSEQUENT_SCAN = 120
const PROTECTED_BRANCH_RE = /^(main|master|prod|production|release(\/.*)?|hotfix(\/.*)?)$/i

function gitText(repo: string, args: string[], timeout = 12_000): Promise<string> {
  return execFileAsync('git', ['-C', repo, '-c', 'core.quotePath=false', ...args], {
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    encoding: 'utf8',
  }).then(({ stdout }) => stdout)
}

async function isCommitAncestorOfHead(repo: string, targetHash: string): Promise<boolean> {
  try {
    await execFileAsync('git', ['-C', repo, 'merge-base', '--is-ancestor', targetHash, 'HEAD'], {
      timeout: 6000,
    })
    return true
  } catch {
    return false
  }
}

function parseConflictFilesFromMergeTree(combinedOutput: string): string[] {
  const files = new Set<string>()
  for (const line of combinedOutput.split('\n')) {
    const tabParts = line.split('\t')
    if (tabParts.length >= 2 && /^\d{6}\s/.test(tabParts[0].trim())) {
      files.add(tabParts[1].trim())
    } else if (line.includes('CONFLICT (')) {
      const match = line.match(/in (.*?)$/)
      if (match?.[1]) files.add(match[1].trim())
    }
  }
  return [...files].filter(Boolean).sort()
}

async function dryRunReverseThreeWayConflicts(repo: string, targetHash: string, parentHash: string, headRef: string): Promise<string[]> {
  try {
    await execFileAsync('git', ['-C', repo, '-c', 'core.quotePath=false', 'merge-tree', '--write-tree', '--merge-base', targetHash, headRef, parentHash], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 10_000,
      encoding: 'utf8',
    })
    return []
  } catch (error: unknown) {
    const err = error as { stdout?: string; stderr?: string; message?: string }
    const combined = `${String(err?.stdout || '')}\n${String(err?.stderr || '')}`
    // Gracefully skip if older Git lacks `--merge-base` on `merge-tree`.
    if (/unknown option|usage: git merge-tree/i.test(combined)) {
      return []
    }
    return parseConflictFilesFromMergeTree(combined)
  }
}

async function readSubsequentTouchingCommits(repo: string, targetHash: string, files: string[]): Promise<SubsequentTouchCommit[]> {
  if (files.length === 0) return []
  const raw = await gitText(repo, [
    'log',
    '--no-merges',
    `--max-count=${MAX_SUBSEQUENT_SCAN}`,
    '--date=short',
    '--pretty=format:__YGGIT_COMMIT__%H%x1f%s%x1f%an%x1f%ad',
    '--name-only',
    `${targetHash}..HEAD`,
    '--',
    ...files,
  ]).catch(() => '')
  if (!raw.trim()) return []

  const results: SubsequentTouchCommit[] = []
  let current: SubsequentTouchCommit | null = null
  for (const line of raw.split('\n')) {
    if (line.startsWith('__YGGIT_COMMIT__')) {
      if (current) results.push(current)
      const [hash = '', subject = '', author = '', date = ''] = line.slice('__YGGIT_COMMIT__'.length).split('\x1f')
      current = {
        hash,
        shortHash: hash.slice(0, 7),
        subject,
        author,
        date,
        overlappingFiles: [],
      }
    } else if (current && line.trim()) {
      current.overlappingFiles.push(line.trim())
    }
  }
  if (current) results.push(current)
  return results
}

function buildStrategyAssessments(params: {
  branch: string
  isOnCurrentBranch: boolean
  targetIsMerge: boolean
  targetHasParent: boolean
  targetFiles: string[]
  selectedFiles?: string[]
  pushedToRemote: boolean
  behindRemoteCount: number
  isProtected: boolean
  subsequentCommits: CherryPickQueueCandidate[]
  subsequentTouching: SubsequentTouchCommit[]
  predictedRevertConflicts: string[]
}): { assessments: Record<RollbackStrategyId, RollbackStrategyAssessment>; recommended: RollbackStrategyId } {
  const {
    branch,
    isOnCurrentBranch,
    targetIsMerge,
    targetHasParent,
    targetFiles,
    selectedFiles,
    pushedToRemote,
    behindRemoteCount,
    isProtected,
    subsequentCommits,
    subsequentTouching,
    predictedRevertConflicts,
  } = params

  if (!isOnCurrentBranch) {
    const notOnBranchDefect: RollbackStrategyDefect = {
      severity: 'danger',
      code: 'NOT_ON_CURRENT_BRANCH',
      summaryKey: 'git.rollback.defectNotOnCurrentBranch',
      params: { branch },
    }
    const disabledAssessment = (strategy: RollbackStrategyId): RollbackStrategyAssessment => ({
      strategy,
      available: false,
      recommended: false,
      disabledReasonKey: 'git.rollback.disabledNotOnCurrentBranch',
      predictedConflictFiles: [],
      erasedCommits: [],
      defects: [notOnBranchDefect],
    })
    return {
      recommended: 'safe_revert',
      assessments: {
        safe_revert: disabledAssessment('safe_revert'),
        isolated_revert_mr: disabledAssessment('isolated_revert_mr'),
        cherry_pick_rebuild: disabledAssessment('cherry_pick_rebuild'),
        file_3way_revert: disabledAssessment('file_3way_revert'),
        local_reset: disabledAssessment('local_reset'),
      },
    }
  }

  const sharedWarnings: RollbackStrategyDefect[] = []
  if (behindRemoteCount > 0) {
    sharedWarnings.push({
      severity: 'warn',
      code: 'BEHIND_UPSTREAM',
      summaryKey: 'git.rollback.defectBehindUpstream',
      params: { count: behindRemoteCount },
    })
  }
  if (subsequentTouching.length > 0) {
    sharedWarnings.push({
      severity: 'warn',
      code: 'SEMANTIC_DEPENDENCY_RISK',
      summaryKey: 'git.rollback.defectSemanticRisk',
      params: { count: subsequentTouching.length },
    })
  }

  const mergeRemergeWarning: RollbackStrategyDefect[] = targetIsMerge
    ? [
        {
          severity: 'danger',
          code: 'REMERGE_SILENT_DROP_RISK',
          summaryKey: 'git.rollback.defectRemergeSilentDrop',
        },
      ]
    : []

  const conflictDefect = (files: string[]): RollbackStrategyDefect[] =>
    files.length > 0
      ? [
          {
            severity: 'warn',
            code: 'PREDICTED_CONFLICTS',
            summaryKey: 'git.rollback.defectPredictedConflicts',
            params: { count: files.length },
          },
        ]
      : []

  const safeRevertAvailable = true
  const isolatedAvailable = true
  const cherryPickAvailable = targetHasParent && subsequentCommits.length > 0
  const fileRevertAvailable = targetHasParent && targetFiles.length > 0

  const effectiveSelectedFiles = selectedFiles?.length ? selectedFiles : targetFiles
  const fileConflicts = predictedRevertConflicts.filter((f) => effectiveSelectedFiles.includes(f))
  const partialFileDefect: RollbackStrategyDefect[] =
    effectiveSelectedFiles.length < targetFiles.length
      ? [
          {
            severity: 'warn',
            code: 'PARTIAL_FILE_INCONSISTENCY',
            summaryKey: 'git.rollback.defectPartialFileInconsistency',
            params: { selected: effectiveSelectedFiles.length, total: targetFiles.length },
          },
        ]
      : []

  const erasedForReset: SubsequentTouchCommit[] = subsequentCommits.map((item) => ({
    hash: item.hash,
    shortHash: item.shortHash,
    subject: item.subject,
    author: item.author,
    date: item.date,
    overlappingFiles: [],
  }))

  let recommended: RollbackStrategyId = 'safe_revert'
  if (isProtected || behindRemoteCount > 0 || predictedRevertConflicts.length > 0) {
    recommended = 'isolated_revert_mr'
  }
  if (targetIsMerge && cherryPickAvailable && subsequentCommits.length <= 25) {
    recommended = 'cherry_pick_rebuild'
  }

  const cherryPickLargeWarning: RollbackStrategyDefect[] =
    subsequentCommits.length > 25
      ? [
          {
            severity: 'warn',
            code: 'CHERRY_PICK_QUEUE_LARGE',
            summaryKey: 'git.rollback.defectCherryPickQueueLarge',
            params: { count: subsequentCommits.length },
          },
        ]
      : []

  const assessments: Record<RollbackStrategyId, RollbackStrategyAssessment> = {
    safe_revert: {
      strategy: 'safe_revert',
      available: safeRevertAvailable,
      recommended: recommended === 'safe_revert',
      predictedConflictFiles: predictedRevertConflicts,
      erasedCommits: [],
      defects: [...conflictDefect(predictedRevertConflicts), ...mergeRemergeWarning, ...sharedWarnings],
    },
    isolated_revert_mr: {
      strategy: 'isolated_revert_mr',
      available: isolatedAvailable,
      recommended: recommended === 'isolated_revert_mr',
      predictedConflictFiles: predictedRevertConflicts,
      erasedCommits: [],
      defects: [...conflictDefect(predictedRevertConflicts), ...mergeRemergeWarning, ...sharedWarnings],
    },
    cherry_pick_rebuild: {
      strategy: 'cherry_pick_rebuild',
      available: cherryPickAvailable,
      recommended: recommended === 'cherry_pick_rebuild',
      disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : subsequentCommits.length === 0 ? 'git.rollback.disabledNoSubsequentCommits' : undefined,
      predictedConflictFiles: [],
      erasedCommits: [],
      defects: [
        {
          severity: 'info',
          code: 'REQUIRES_TREE_SYNC_NOT_PLAIN_MERGE',
          summaryKey: 'git.rollback.defectTreeSyncExportHint',
        },
        ...cherryPickLargeWarning,
        ...sharedWarnings,
      ],
    },
    file_3way_revert: {
      strategy: 'file_3way_revert',
      available: fileRevertAvailable,
      recommended: false,
      disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : targetFiles.length === 0 ? 'git.rollback.disabledNoTargetFiles' : undefined,
      predictedConflictFiles: fileConflicts,
      erasedCommits: [],
      defects: [...partialFileDefect, ...conflictDefect(fileConflicts), ...sharedWarnings],
    },
    local_reset: {
      strategy: 'local_reset',
      available: targetHasParent,
      recommended: false,
      disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : undefined,
      predictedConflictFiles: [],
      erasedCommits: erasedForReset,
      defects: [
        {
          severity: 'danger',
          code: 'OVERWRITES_SUBSEQUENT_COMMITS',
          summaryKey: pushedToRemote ? 'git.rollback.defectResetPushedDanger' : 'git.rollback.defectResetLocalDanger',
          params: { count: erasedForReset.length },
        },
      ],
    },
  }

  return { assessments, recommended }
}

/**
 * Inspect target commit history, downstream colleague edits, virtual reverse-merge conflicts,
 * and Re-merge silent-drop risks without modifying the working tree.
 */
export async function probeRollbackImpact(params: { repo?: string; hash: string; files?: string[] }): Promise<RollbackImpactReport> {
  const repo = await resolveGitRepo(params.repo)
  const cleanHash = sanitizeRevisionArg(params.hash)
  const resolvedTarget = (await gitText(repo, ['rev-parse', '--verify', `${cleanHash}^{commit}`])).trim()

  const [branchRaw, headOidRaw, parentsLine, metaLine, targetFilesRaw, remoteBranchesRaw, aheadBehindRaw, isOnCurrentBranch] = await Promise.all([
    gitText(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'HEAD'),
    gitText(repo, ['rev-parse', 'HEAD']),
    gitText(repo, ['rev-list', '--parents', '-n', '1', resolvedTarget]),
    gitText(repo, ['log', '-1', '--pretty=format:%s%x1f%an', resolvedTarget]),
    gitText(repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--first-parent', resolvedTarget]).catch(() => ''),
    gitText(repo, ['branch', '-r', '--contains', resolvedTarget]).catch(() => ''),
    gitText(repo, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']).catch(() => ''),
    isCommitAncestorOfHead(repo, resolvedTarget),
  ])

  const subsequentRaw = isOnCurrentBranch
    ? await gitText(repo, [
        'log',
        '--reverse',
        `--max-count=${MAX_SUBSEQUENT_SCAN}`,
        '--date=short',
        '--pretty=format:%H%x1f%P%x1f%s%x1f%an%x1f%ad',
        `${resolvedTarget}..HEAD`,
      ]).catch(() => '')
    : ''

  const branch = branchRaw.trim() || 'HEAD'
  const headOid = headOidRaw.trim()
  const parentParts = parentsLine.trim().split(/\s+/).filter(Boolean)
  const parents = parentParts.slice(1)
  const [subject = '', author = ''] = metaLine.split('\x1f')
  const targetFiles = targetFilesRaw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const pushedToRemote = Boolean(remoteBranchesRaw.trim())
  const behindRemoteCount = Number(aheadBehindRaw.trim().split(/\s+/)[1] || 0) || 0
  const isTargetBranchProtectedHint = PROTECTED_BRANCH_RE.test(branch)

  const cherryPickQueue: CherryPickQueueCandidate[] = subsequentRaw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash = '', pLine = '', cSubject = '', cAuthor = '', cDate = ''] = line.split('\x1f')
      const cParents = pLine.trim().split(/\s+/).filter(Boolean)
      const isMerge = cParents.length > 1
      return {
        hash,
        shortHash: hash.slice(0, 7),
        subject: cSubject,
        author: cAuthor,
        date: cDate,
        isMerge,
        selectedByDefault: !isMerge,
      }
    })

  const [subsequentTouchingCommits, predictedRevertConflicts] = isOnCurrentBranch
    ? await Promise.all([
        readSubsequentTouchingCommits(repo, resolvedTarget, targetFiles),
        parents[0] ? dryRunReverseThreeWayConflicts(repo, resolvedTarget, parents[0], headOid) : Promise.resolve([]),
      ])
    : [[], []]

  const { assessments, recommended } = buildStrategyAssessments({
    branch,
    isOnCurrentBranch,
    targetIsMerge: parents.length > 1,
    targetHasParent: parents.length > 0,
    targetFiles,
    selectedFiles: params.files,
    pushedToRemote,
    behindRemoteCount,
    isProtected: isTargetBranchProtectedHint,
    subsequentCommits: cherryPickQueue,
    subsequentTouching: subsequentTouchingCommits,
    predictedRevertConflicts,
  })

  return {
    repo,
    branch,
    headOid,
    targetCommit: {
      hash: resolvedTarget,
      shortHash: resolvedTarget.slice(0, 7),
      subject,
      author,
      parents,
      isMerge: parents.length > 1,
      files: targetFiles,
    },
    pushedToRemote,
    behindRemoteCount,
    isTargetBranchProtectedHint,
    isOnCurrentBranch,
    subsequentCommitCount: cherryPickQueue.length,
    subsequentTouchingCommits,
    cherryPickQueue,
    assessments,
    recommendedStrategy: recommended,
  }
}

/**
 * Detect whether `targetTip` historically reverted earlier commits reachable from `sourceTip`,
 * which causes a subsequent normal 3-way merge of `sourceTip -> targetTip` to silently drop
 * those earlier source changes with zero Git conflict markers.
 */
export async function detectRevertedSourceCommits(params: { repo: string; targetTip: string; sourceTip: string; mergeBaseHash?: string }): Promise<RevertedMergeLossWarning[]> {
  const repo = await resolveGitRepo(params.repo)
  const target = sanitizeRevisionArg(params.targetTip)
  const source = sanitizeRevisionArg(params.sourceTip)
  const mergeBase = params.mergeBaseHash ? sanitizeRevisionArg(params.mergeBaseHash) : (await gitText(repo, ['merge-base', target, source]).catch(() => '')).trim()
  const range = mergeBase ? `${mergeBase}..${target}` : target

  const raw = await gitText(repo, ['log', '--max-count=150', '--pretty=format:__YGG_REV__%H%x1f%s%x1f%b', range]).catch(() => '')
  if (!raw.trim()) return []

  const warnings: RevertedMergeLossWarning[] = []
  const records = raw.split('__YGG_REV__').filter(Boolean)
  for (const record of records) {
    const [revHash = '', revSubject = '', revBody = ''] = record.split('\x1f')
    const combinedText = `${revSubject}\n${revBody}`
    if (!/^revert\b/i.test(revSubject.trim()) && !/This reverts commit/i.test(combinedText)) continue

    const referencedHashes = [...combinedText.matchAll(/This reverts commit\s+([a-f0-9]{7,64})/gi)].map((m) => m[1])
    const affected: Array<{ hash: string; shortHash: string; subject: string }> = []

    for (const origRef of referencedHashes) {
      const parentsRaw = (await gitText(repo, ['rev-list', '--parents', '-n', '1', origRef]).catch(() => '')).trim()
      if (!parentsRaw) continue
      const parts = parentsRaw.split(/\s+/).filter(Boolean)
      const origHash = parts[0]
      // For a reverted merge commit M (parents: p1=main, p2=feature), check both M and p2+ against sourceTip.
      const ancestorCandidates = parts.length > 2 ? [origHash, ...parts.slice(2)] : [origHash]
      let hitsSource = false
      for (const candidate of ancestorCandidates) {
        const isAnc = await execFileAsync('git', ['-C', repo, 'merge-base', '--is-ancestor', candidate, source], { timeout: 5000 })
          .then(() => true)
          .catch(() => false)
        if (isAnc) {
          hitsSource = true
          break
        }
      }
      if (hitsSource) {
        const origSub = (await gitText(repo, ['log', '-1', '--pretty=format:%s', origHash]).catch(() => '')).trim()
        affected.push({ hash: origHash, shortHash: origHash.slice(0, 7), subject: origSub || origHash.slice(0, 7) })
      }
    }

    if (affected.length > 0) {
      warnings.push({
        revertCommitHash: revHash,
        revertCommitSubject: revSubject.trim(),
        affectedSourceCommits: affected,
      })
    }
  }

  return warnings
}
