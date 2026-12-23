import type { GitCaseIssue } from '@/lib/git/case-sensitivity'
import { resolveTeamMemberForAuthor } from '@/lib/git/commit-filter'
import type { BranchCiStatusSummary, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { getBranchCommitHashes, stripKnownRemotePrefix } from '@/lib/git/topology'
import type { GitBranch, GitCommit, GitFileChange, GitRemoteProbe, GitWorktree, GitWorktreeEntry, RepoSensitiveFinding } from '@/lib/git/types'
import type { TeamConflictRadarWarning, TeamDirectoryPayload } from '@/lib/team/types'

export type BranchInboxBucket = 'conflict' | 'agent_ready' | 'ahead_review'

export type RepoInboxTaskKind =
  | 'sensitive'
  | 'case_issue'
  | 'branch_conflict'
  | 'mr'
  | 'worktree'
  | 'secondary_worktree'
  | 'branch_agent_ready'
  | 'remote_update'
  | 'branch_ahead'
  | 'workdesk_rule'
  | 'workdesk_agent'

export type RepoInboxSeverity = 'fail' | 'warn' | 'accent' | 'neutral'

export interface RepoInboxTaskMeta {
  ownerLabel?: string
  ownerUsername?: string
  ownerGroupNames?: string[]
  fileCount?: number
  insertions?: number
  deletions?: number
  findingCount?: number
  issuePaths?: string[]
  aheadCount?: number
  agentNames?: string[]
  agentCommitCount?: number
  humanCommitCount?: number
  radarPeers?: string[]
  conflictFiles?: string[]
  overlappingFiles?: string[]
  mergeConflicts?: number
  lastCommitSubject?: string
  mrNumber?: number
  sourceBranch?: string
  targetBranch?: string
  authorUsername?: string
  pipelineStatus?: string
  mergeableStatus?: string
  remoteName?: string
  remoteBranch?: string
  workdeskCardTitle?: string
  workdeskItemCount?: number
  workdeskState?: string
  workdeskCategory?: string
  matchSummary?: string
}

export interface RepoInboxTask {
  id: string
  kind: RepoInboxTaskKind
  severity: RepoInboxSeverity
  priorityScore: number
  title: string
  detail: string
  countLabel?: string
  branchName?: string
  worktreePath?: string
  remoteBranchName?: string
  workdeskTaskId?: string
  source?: 'git' | 'rule' | 'agent'
  mr?: PlatformMergeRequestSummary
  meta?: RepoInboxTaskMeta
}

export interface BranchInboxItem {
  branch: GitBranch
  bucket: BranchInboxBucket
  priorityScore: number
  agentNames: string[]
  agentCommitCount: number
  humanCommitCount: number
  radarWarnings: TeamConflictRadarWarning[]
  ciStatus?: BranchCiStatusSummary['status']
  mergeConflicts: number
  aheadCount: number
  lastCommitSubject: string
  lastCommitDate: string
  ownerLabel?: string
  ownerUsername?: string
  ownerGroupNames?: string[]
}

export interface BranchDecisionSummary {
  totalCommits: number
  agentCommits: number
  humanCommits: number
  agentNames: string[]
  totalFiles: number
  addedFiles: number
  modifiedFiles: number
  deletedFiles: number
  configFiles: string[]
  sensitiveSurfaceFiles: string[]
  radarWarnings: TeamConflictRadarWarning[]
  ciSummary?: BranchCiStatusSummary
}

const DECISION_CONFIG_FILE_RE =
  /(?:^|\/)(?:\.env(?:\.[A-Za-z0-9_.-]+)?|Dockerfile(?:\.[A-Za-z0-9_.-]+)?|docker-compose[A-Za-z0-9_.-]*\.ya?ml|package\.json|tsconfig[A-Za-z0-9_.-]*\.json|go\.mod|Cargo\.toml|pyproject\.toml|next\.config\.[A-Za-z0-9]+)$|\.(?:config|conf)\.[A-Za-z0-9]+$|(?:\.ya?ml|\.toml|\.ini)$|(?:^|\/)(?:config|conf|deploy|helm|k8s)\//i

const DECISION_SENSITIVE_SURFACE_RE =
  /(?:^|\/)(?:app\/api\/|services\/.*(?:auth|security|router|db|policy|vault)|lib\/(?:auth|security)\/|db\.ts$|schema\.|migrations?\/|middleware\.|proxy\.)/i

export function isDecisionConfigPath(filePath: string): boolean {
  return DECISION_CONFIG_FILE_RE.test(filePath.trim())
}

export function isDecisionSensitiveSurfacePath(filePath: string): boolean {
  return DECISION_SENSITIVE_SURFACE_RE.test(filePath.trim())
}

function resolveOwnerMetadata(params: { commit?: GitCommit; fallbackAuthor?: string; directory?: TeamDirectoryPayload }): {
  ownerLabel?: string
  ownerUsername?: string
  ownerGroupNames?: string[]
} {
  const member = resolveTeamMemberForAuthor({
    commit: params.commit,
    fallbackAuthor: params.fallbackAuthor,
    directory: params.directory,
  })
  if (member) {
    const groupIdSet = new Set(member.groupIds || [])
    const ownerGroupNames = (params.directory?.groups || []).filter((g) => groupIdSet.has(g.id) || (g.memberIds || []).includes(member.id)).map((g) => g.name)
    const display = member.displayName && member.displayName !== member.username ? `${member.displayName} (@${member.username})` : `@${member.username}`
    return {
      ownerLabel: display,
      ownerUsername: member.username,
      ...(ownerGroupNames.length > 0 ? { ownerGroupNames } : {}),
    }
  }

  const rawAuthor = params.commit?.author?.trim() || params.fallbackAuthor?.trim()
  return rawAuthor ? { ownerLabel: rawAuthor } : {}
}

/**
 * Aggregate actionable local branches into prioritized buckets (`conflict`, `agent_ready`, `ahead_review`)
 * for the Sidebar Branch Inbox without triggering extra network or Git CLI calls.
 */
export function classifyBranchInbox(params: {
  branches: readonly GitBranch[]
  primaryBranch?: string
  commits: readonly GitCommit[]
  remoteNames?: readonly string[]
  radarByBranch?: ReadonlyMap<string, TeamConflictRadarWarning[]>
  ciByBranch?: ReadonlyMap<string, BranchCiStatusSummary>
  teamDirectory?: TeamDirectoryPayload
}): BranchInboxItem[] {
  const trunk = (params.primaryBranch || 'main').trim()
  const commitByHash = new Map<string, GitCommit>()
  for (const c of params.commits) {
    commitByHash.set(c.hash, c)
  }

  const trunkTipHash = params.branches.find((b) => b.name === trunk)?.tip || ''
  const trunkHashes = trunkTipHash ? getBranchCommitHashes(trunk, params.commits as GitCommit[], [...(params.remoteNames || [])]) : new Set<string>()

  const items: BranchInboxItem[] = []
  for (const branch of params.branches) {
    if (!branch.name || branch.name === trunk || branch.mergedIntoPrimary) continue

    const tipCommit = branch.tip ? commitByHash.get(branch.tip) : undefined
    const radarWarnings = params.radarByBranch?.get(branch.name) || []
    const mergeConflicts = branch.abandonment?.mergeConflicts ?? 0
    const ciSummary = params.ciByBranch?.get(branch.name)

    // Collect loaded commits unique to this branch relative to trunk (bounded by loaded window)
    const branchHashes = branch.tip ? getBranchCommitHashes(branch.name, params.commits as GitCommit[], [...(params.remoteNames || [])]) : new Set<string>()
    let agentCommitCount = 0
    let humanCommitCount = 0
    const agentNameSet = new Set<string>()

    for (const h of branchHashes) {
      if (trunkHashes.has(h)) continue
      const c = commitByHash.get(h)
      if (!c) continue
      if (c.attribution?.kind === 'agent') {
        agentCommitCount += 1
        if (c.attribution.agentName) agentNameSet.add(c.attribution.agentName)
      } else {
        humanCommitCount += 1
      }
    }

    // Fallback when commits window only includes tip
    if (agentCommitCount === 0 && tipCommit?.attribution?.kind === 'agent') {
      agentCommitCount = 1
      if (tipCommit.attribution.agentName) agentNameSet.add(tipCommit.attribution.agentName)
    }

    const aheadCount = branch.aheadPrimary ?? branch.ahead ?? agentCommitCount + humanCommitCount
    const hasConflict = radarWarnings.length > 0 || mergeConflicts > 0
    const hasAgentWork = agentCommitCount > 0

    if (!hasConflict && !hasAgentWork && aheadCount <= 0 && !branch.current) {
      continue
    }

    const bucket: BranchInboxBucket = hasConflict ? 'conflict' : hasAgentWork ? 'agent_ready' : 'ahead_review'
    let priorityScore = aheadCount
    if (bucket === 'conflict') priorityScore += 1000 + radarWarnings.length * 100 + mergeConflicts * 50
    else if (bucket === 'agent_ready') priorityScore += 500 + agentCommitCount * 20
    if (ciSummary?.status === 'failed') priorityScore += 200
    if (branch.current) priorityScore += 10

    const branchOwnerCommit =
      tipCommit?.attribution?.kind === 'agent'
        ? (() => {
            for (const h of branchHashes) {
              if (trunkHashes.has(h)) continue
              const c = commitByHash.get(h)
              if (c && c.attribution?.kind !== 'agent' && c.author) return c
            }
            return tipCommit
          })()
        : tipCommit

    const ownerMeta = resolveOwnerMetadata({
      commit: branchOwnerCommit,
      fallbackAuthor: branch.author,
      directory: params.teamDirectory,
    })

    items.push({
      branch,
      bucket,
      priorityScore,
      agentNames: Array.from(agentNameSet).sort(),
      agentCommitCount,
      humanCommitCount,
      radarWarnings,
      ciStatus: ciSummary?.status,
      mergeConflicts,
      aheadCount,
      lastCommitSubject: tipCommit?.subject || '',
      lastCommitDate: tipCommit?.date || branch.date || '',
      ...ownerMeta,
    })
  }

  return items.sort((a, b) => b.priorityScore - a.priorityScore)
}

/**
 * Unify all actionable repository tasks (hygiene alerts, dirty worktrees, collisions,
 * open/conflicting MRs, Agent-ready branches, remote pulls, and unmerged ahead branches)
 * into a prioritized single-list Inbox.
 */
export function buildRepoInboxTasks(params: {
  branches: readonly GitBranch[]
  primaryBranch?: string
  currentBranch?: string
  commits: readonly GitCommit[]
  remoteNames?: readonly string[]
  worktree?: GitWorktree | null
  worktrees?: readonly GitWorktreeEntry[]
  sensitiveFindings?: readonly RepoSensitiveFinding[]
  caseIssues?: readonly GitCaseIssue[]
  remoteUpdates?: readonly GitRemoteProbe[]
  openMrs?: readonly PlatformMergeRequestSummary[]
  radarByBranch?: ReadonlyMap<string, TeamConflictRadarWarning[]>
  ciByBranch?: ReadonlyMap<string, BranchCiStatusSummary>
  teamDirectory?: TeamDirectoryPayload
  currentTeamUsername?: string
}): RepoInboxTask[] {
  const tasks: RepoInboxTask[] = []
  const remoteNames = [...(params.remoteNames || [])]

  // 1. Hygiene & security alerts (highest urgency)
  if (params.sensitiveFindings && params.sensitiveFindings.length > 0) {
    const first = params.sensitiveFindings[0]
    tasks.push({
      id: 'inbox:sensitive',
      kind: 'sensitive',
      severity: 'fail',
      priorityScore: 3000 + params.sensitiveFindings.length * 10,
      title: first.filePath,
      detail: `${first.reason} (${first.filePath})`,
      countLabel: String(params.sensitiveFindings.length),
      branchName: first.scope === 'dirty' ? undefined : first.branch,
      meta: {
        findingCount: params.sensitiveFindings.length,
        issuePaths: params.sensitiveFindings.slice(0, 4).map((f) => f.filePath),
        lastCommitSubject: first.reason,
      },
    })
  }

  if (params.caseIssues && params.caseIssues.length > 0) {
    const first = params.caseIssues[0]
    tasks.push({
      id: 'inbox:case',
      kind: 'case_issue',
      severity: 'warn',
      priorityScore: 2500 + params.caseIssues.length * 10,
      title: first.paths[0] || 'case collision',
      detail: first.paths.join(' · '),
      countLabel: String(params.caseIssues.length),
      meta: {
        findingCount: params.caseIssues.length,
        issuePaths: first.paths.slice(0, 4),
      },
    })
  }

  // 2. Dirty working tree / secondary worktrees needing commit or switch
  if (params.worktree && params.worktree.files > 0) {
    const wtMember = params.currentTeamUsername ? resolveTeamMemberForAuthor({ fallbackAuthor: params.currentTeamUsername, directory: params.teamDirectory }) : undefined
    tasks.push({
      id: 'inbox:worktree:current',
      kind: 'worktree',
      severity: 'accent',
      priorityScore: 1600 + params.worktree.files,
      title: params.currentBranch || 'Working tree',
      detail: `+${params.worktree.insertions} -${params.worktree.deletions} (${params.worktree.files})`,
      countLabel: String(params.worktree.files),
      branchName: params.currentBranch,
      meta: {
        ...(wtMember
          ? { ownerLabel: `${wtMember.displayName} (@${wtMember.username})`, ownerUsername: wtMember.username }
          : params.currentTeamUsername
            ? { ownerLabel: `@${params.currentTeamUsername}`, ownerUsername: params.currentTeamUsername }
            : {}),
        fileCount: params.worktree.files,
        insertions: params.worktree.insertions,
        deletions: params.worktree.deletions,
      },
    })
  }

  if (params.worktrees) {
    for (const wt of params.worktrees) {
      if (wt.current || !wt.dirty) continue
      const wtLabel = wt.branch || wt.path.split('/').filter(Boolean).pop() || wt.path
      const dirtyCount = wt.dirtyCount ?? 1
      tasks.push({
        id: `inbox:worktree:${wt.path}`,
        kind: 'secondary_worktree',
        severity: 'accent',
        priorityScore: 1300 + dirtyCount,
        title: wtLabel,
        detail: `${wt.path} (${dirtyCount})`,
        countLabel: String(dirtyCount),
        worktreePath: wt.path,
        meta: {
          fileCount: dirtyCount,
        },
      })
    }
  }

  // 3. Open MRs: avoid duplicating healthy MRs listed in the Merge Requests panel below;
  // surface only blocked / conflicting / CI-failing MRs here while tracking open source branches.
  const mrBranchSet = new Set<string>()
  const seenMrKeys = new Set<string>()
  for (const mr of params.openMrs || []) {
    if (mr.state !== 'open') continue
    const mrKey = `${mr.provider}:${mr.remoteName || ''}:${mr.number}`
    if (seenMrKeys.has(mrKey)) continue
    seenMrKeys.add(mrKey)
    if (mr.sourceBranch) mrBranchSet.add(stripKnownRemotePrefix(mr.sourceBranch, remoteNames))

    const isConflicting = mr.mergeableStatus === 'conflicting'
    const isBlocked = mr.mergeableStatus === 'blocked'
    const isCiFailed = mr.pipelineStatus === 'failed'
    if (!isConflicting && !isBlocked && !isCiFailed) continue

    const prefix = mr.provider === 'gitlab' ? '!' : '#'
    const mrOwner = resolveOwnerMetadata({
      fallbackAuthor: mr.author?.name || mr.author?.username,
      directory: params.teamDirectory,
    })
    tasks.push({
      id: `inbox:mr:${mrKey}`,
      kind: 'mr',
      severity: 'fail',
      priorityScore: isConflicting ? 2100 : isCiFailed ? 1900 : 1750,
      title: `${prefix}${mr.number} ${mr.title}`,
      detail: `${mr.sourceBranch} -> ${mr.targetBranch}`,
      mr,
      meta: {
        ...mrOwner,
        ...(mr.author?.username && !mrOwner.ownerUsername ? { ownerUsername: mr.author.username } : {}),
        mrNumber: mr.number,
        sourceBranch: mr.sourceBranch,
        targetBranch: mr.targetBranch,
        authorUsername: mr.author?.username,
        pipelineStatus: mr.pipelineStatus,
        mergeableStatus: mr.mergeableStatus,
      },
    })
  }

  // 4. Branch classification items (collisions, agent-ready, ahead review)
  const branchItems = classifyBranchInbox({
    branches: params.branches,
    primaryBranch: params.primaryBranch,
    commits: params.commits,
    remoteNames,
    radarByBranch: params.radarByBranch,
    ciByBranch: params.ciByBranch,
    teamDirectory: params.teamDirectory,
  })

  for (const item of branchItems) {
    if (item.bucket === 'conflict') {
      const peer = item.radarWarnings[0]
      const conflictFiles = [...new Set(item.radarWarnings.flatMap((w) => w.conflictFiles))].slice(0, 4)
      const overlappingFiles = [...new Set(item.radarWarnings.flatMap((w) => w.overlappingPaths))].slice(0, 4)
      tasks.push({
        id: `inbox:branch:${item.branch.name}`,
        kind: 'branch_conflict',
        severity: 'fail',
        priorityScore: item.priorityScore + 1000,
        title: item.branch.name,
        detail: peer
          ? `@${peer.username}: ${peer.conflictFiles[0] || peer.overlappingPaths[0] || item.lastCommitSubject || item.branch.name}`
          : item.lastCommitSubject || item.branch.name,
        countLabel: item.aheadCount > 0 ? `+${item.aheadCount}` : undefined,
        branchName: item.branch.name,
        meta: {
          ownerLabel: item.ownerLabel,
          ownerUsername: item.ownerUsername || peer?.username,
          ownerGroupNames: item.ownerGroupNames,
          aheadCount: item.aheadCount,
          mergeConflicts: item.mergeConflicts,
          radarPeers: [...new Set(item.radarWarnings.map((w) => w.username))],
          conflictFiles,
          overlappingFiles,
          lastCommitSubject: item.lastCommitSubject,
        },
      })
      continue
    }

    if (item.bucket === 'agent_ready') {
      tasks.push({
        id: `inbox:branch:${item.branch.name}`,
        kind: 'branch_agent_ready',
        severity: 'accent',
        priorityScore: item.priorityScore + 900,
        title: item.branch.name,
        detail: [item.agentNames[0] || 'Agent', item.lastCommitSubject].filter(Boolean).join(' · '),
        countLabel: item.aheadCount > 0 ? `+${item.aheadCount}` : undefined,
        branchName: item.branch.name,
        meta: {
          ownerLabel: item.ownerLabel,
          ownerUsername: item.ownerUsername,
          ownerGroupNames: item.ownerGroupNames,
          aheadCount: item.aheadCount,
          agentNames: item.agentNames,
          agentCommitCount: item.agentCommitCount,
          humanCommitCount: item.humanCommitCount,
          lastCommitSubject: item.lastCommitSubject,
        },
      })
      continue
    }

    // Skip plain ahead_review if an open MR already represents this source branch
    if (mrBranchSet.has(item.branch.name)) continue
    tasks.push({
      id: `inbox:branch:${item.branch.name}`,
      kind: 'branch_ahead',
      severity: 'neutral',
      priorityScore: item.priorityScore + 700,
      title: item.branch.name,
      detail: item.lastCommitSubject || item.branch.name,
      countLabel: item.aheadCount > 0 ? `+${item.aheadCount}` : undefined,
      branchName: item.branch.name,
      meta: {
        ownerLabel: item.ownerLabel,
        ownerUsername: item.ownerUsername,
        ownerGroupNames: item.ownerGroupNames,
        aheadCount: item.aheadCount,
        lastCommitSubject: item.lastCommitSubject,
      },
    })
  }

  // 5. Tracked remote updates waiting to pull
  const trackedRemoteSet = new Set(params.branches.map((b) => b.upstream).filter((u): u is string => Boolean(u)))
  for (const probe of params.remoteUpdates || []) {
    if (probe.status !== 'ahead') continue
    if (trackedRemoteSet.size > 0 && !trackedRemoteSet.has(probe.name)) continue
    tasks.push({
      id: `inbox:remote:${probe.name}`,
      kind: 'remote_update',
      severity: 'warn',
      priorityScore: 950,
      title: probe.name,
      detail: `${probe.remote}/${probe.branch}`,
      remoteBranchName: probe.name,
      meta: {
        remoteName: probe.remote,
        remoteBranch: probe.branch,
      },
    })
  }

  return tasks.sort((a, b) => b.priorityScore - a.priorityScore || a.id.localeCompare(b.id))
}

/**
 * Compute zero-token deterministic 30-second review metrics over a Branch Net Diff session.
 */
export function buildBranchDecisionSummary(params: {
  commits: readonly GitCommit[]
  uniqueHashes: readonly string[]
  files: readonly GitFileChange[]
  radarWarnings?: readonly TeamConflictRadarWarning[]
  ciSummary?: BranchCiStatusSummary
}): BranchDecisionSummary {
  const uniqueSet = new Set(params.uniqueHashes)
  const relevantCommits = uniqueSet.size > 0 ? params.commits.filter((c) => uniqueSet.has(c.hash)) : []

  let agentCommits = 0
  let humanCommits = 0
  const agentNameSet = new Set<string>()
  for (const c of relevantCommits) {
    if (c.attribution?.kind === 'agent') {
      agentCommits += 1
      if (c.attribution.agentName) agentNameSet.add(c.attribution.agentName)
    } else {
      humanCommits += 1
    }
  }

  let addedFiles = 0
  let modifiedFiles = 0
  let deletedFiles = 0
  const configFiles: string[] = []
  const sensitiveSurfaceFiles: string[] = []
  for (const file of params.files) {
    const code = (file.status || 'M').trim().toUpperCase()[0] || 'M'
    if (code === 'A') addedFiles += 1
    else if (code === 'D') deletedFiles += 1
    else modifiedFiles += 1
    if (isDecisionConfigPath(file.path)) configFiles.push(file.path)
    if (isDecisionSensitiveSurfacePath(file.path)) sensitiveSurfaceFiles.push(file.path)
  }

  return {
    totalCommits: relevantCommits.length || params.uniqueHashes.length,
    agentCommits,
    humanCommits,
    agentNames: Array.from(agentNameSet).sort(),
    totalFiles: params.files.length,
    addedFiles,
    modifiedFiles,
    deletedFiles,
    configFiles,
    sensitiveSurfaceFiles,
    radarWarnings: [...(params.radarWarnings || [])],
    ciSummary: params.ciSummary,
  }
}
