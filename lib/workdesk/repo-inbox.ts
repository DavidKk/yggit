import type { RepoInboxSeverity, RepoInboxTask, RepoInboxTaskKind } from '@/lib/git/branch-inbox'
import type { GitBranch } from '@/lib/git/types'
import type { WorkdeskAgentTask, WorkdeskAgentTaskMatch } from '@/lib/workdesk/agent-tasks'
import { buildSelfIdentitySet, matchesAuthorIdentity, parseIdentityAliasEntries, type SelfIdentitySet } from '@/lib/workdesk/author-identity'
import { isWorkdeskTargetIgnoredInList } from '@/lib/workdesk/ignored-targets'
import {
  DEFAULT_WORKDESK_TASK_FILTER,
  getNormalizedSelectedAuthors,
  isWorkdeskTaskFilterActive,
  matchesSpecificAuthorKey,
  type WorkdeskSeverityFilterMode,
  type WorkdeskTaskFilterState,
} from '@/lib/workdesk/task-filter'
import type { WorkdeskIgnoredTarget, WorkdeskStoreData, WorkItem } from '@/lib/workdesk/types'

/**
 * Maps real-time Git Inbox task kinds to canonical Workdesk card/rule IDs
 * so overlapping signals are deduplicated and share Workdesk ignore state.
 */
const INBOX_KIND_TO_WORKDESK_TASK_ID: Partial<Record<RepoInboxTaskKind, string>> = {
  sensitive: 'review-sensitive-secrets',
  case_issue: 'standard-case-sensitivity',
  worktree: 'review-pending-commits',
  secondary_worktree: 'worktree-parallel-dev',
  remote_update: 'sync-default-branches',
  branch_conflict: 'merge-diverged-branches',
}

export function resolveWorkdeskTaskIdForInboxKind(kind: RepoInboxTaskKind): string | undefined {
  return INBOX_KIND_TO_WORKDESK_TASK_ID[kind]
}

function normalizeToken(value?: string): string {
  return (value || '')
    .trim()
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

function extractAliasFromRepo(repo: string, displayPath?: string): string {
  const source = (displayPath || repo || '').trim().replace(/[\\/]+$/, '')
  if (!source) return ''
  const parts = source.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || source
}

/**
 * Matches a Workdesk finding/item/agent-match against the currently opened repository
 * across Local paths, Edge IDs, remote slugs, and repository aliases.
 */
export function matchesWorkdeskRepo(entry: { repoId?: string; repoAlias?: string; repoKey?: string }, repo: string, displayPath?: string): boolean {
  const repoToken = normalizeToken(repo)
  const displayToken = normalizeToken(displayPath)
  const aliasToken = normalizeToken(extractAliasFromRepo(repo, displayPath))
  if (!repoToken && !displayToken) return false

  const entryId = normalizeToken(entry.repoId || entry.repoKey)
  const entryAlias = normalizeToken(entry.repoAlias)

  if (entryId && (entryId === repoToken || (displayToken && entryId === displayToken))) return true
  if (entryAlias && aliasToken && entryAlias === aliasToken) return true
  if (entryAlias && (repoToken.endsWith(`/${entryAlias}`) || repoToken.endsWith(`\\${entryAlias}`))) return true
  if (entryId && aliasToken && (entryId.endsWith(`/${aliasToken}`) || entryId.endsWith(`\\${aliasToken}`))) return true
  // Handle mode-prefixed agent match keys such as "local:/path/to/repo" or "edge:edge_123"
  const strippedEntryId = entryId.replace(/^(?:local|edge):/, '')
  if (strippedEntryId && (strippedEntryId === repoToken || (displayToken && strippedEntryId === displayToken))) return true
  return false
}

function mapMatchSeverity(severity: WorkdeskAgentTaskMatch['severity']): RepoInboxSeverity {
  if (severity === 'blocking') return 'fail'
  if (severity === 'warning') return 'warn'
  return 'accent'
}

function mapWorkItemSeverity(state: 'safe' | 'warn' | 'bad'): RepoInboxSeverity {
  if (state === 'bad') return 'fail'
  if (state === 'warn') return 'warn'
  return 'neutral'
}

function severityRank(severity: RepoInboxSeverity): number {
  if (severity === 'fail') return 3
  if (severity === 'warn') return 2
  if (severity === 'accent') return 1
  return 0
}

function matchesInboxSeverity(severity: RepoInboxSeverity, mode: WorkdeskSeverityFilterMode): boolean {
  if (mode === 'all') return true
  if (mode === 'warning_up') return severity === 'fail' || severity === 'warn'
  return severity === 'fail'
}

function matchesRealtimeTaskOwner(params: {
  task: RepoInboxTask
  filter: WorkdeskTaskFilterState
  branches: readonly GitBranch[]
  self: SelfIdentitySet
  repoHasMyActivity: boolean
}): boolean {
  const { task, filter, branches, self, repoHasMyActivity } = params
  if (filter.ownerMode === 'all') return true
  const selectedAuthors = getNormalizedSelectedAuthors(filter)
  const includeMine = Boolean(filter.includeMine)

  const matchesMine = (): boolean => {
    if (task.kind === 'worktree' || task.kind === 'sensitive') return true
    if (task.kind === 'remote_update' || task.kind === 'case_issue') return repoHasMyActivity
    const bMeta = task.branchName ? branches.find((b) => b.name === task.branchName) : undefined
    const mrName = typeof task.mr?.author === 'string' ? task.mr.author : task.mr?.author?.name || task.mr?.author?.username
    const mrUser = typeof task.mr?.author === 'object' ? task.mr?.author?.username : undefined
    const a = bMeta?.author || mrName || task.meta?.ownerLabel || task.meta?.authorUsername
    const e = bMeta?.authorEmail || mrUser || task.meta?.ownerUsername
    if (a || e) return matchesAuthorIdentity({ author: a, authorEmail: e }, self)
    return repoHasMyActivity
  }

  if (filter.ownerMode === 'mine' && selectedAuthors.length === 0) {
    return matchesMine()
  }

  // Local working-tree edits & dirty secrets belong directly to the local developer
  if (task.kind === 'worktree' || task.kind === 'sensitive') {
    return includeMine && selectedAuthors.length > 0
  }

  // Shared repository-wide tasks follow the active-personal-repository rule
  if (task.kind === 'remote_update' || task.kind === 'case_issue') {
    return includeMine && selectedAuthors.length > 0 ? repoHasMyActivity : false
  }

  const branchMeta = task.branchName ? branches.find((b) => b.name === task.branchName) : undefined
  const mrAuthorName = typeof task.mr?.author === 'string' ? task.mr.author : task.mr?.author?.name || task.mr?.author?.username
  const mrAuthorUser = typeof task.mr?.author === 'object' ? task.mr?.author?.username : undefined
  const author = branchMeta?.author || mrAuthorName || task.meta?.ownerLabel || task.meta?.authorUsername
  const authorEmail = branchMeta?.authorEmail || mrAuthorUser || task.meta?.ownerUsername

  if (filter.ownerMode === 'others') {
    if ((author || authorEmail) && self.hasIdentity) {
      return !matchesAuthorIdentity({ author, authorEmail }, self)
    }
    return false
  }

  if (selectedAuthors.length > 0) {
    if (includeMine && matchesMine()) return true
    if (author || authorEmail) {
      return selectedAuthors.some((key) => matchesSpecificAuthorKey(author, authorEmail, key))
    }
    return false
  }

  return true
}

/**
 * Unifies real-time single-repo Git Inbox signals with persisted Workdesk rule cards
 * and Agent Watch task matches for the active repository.
 *
 * - Overlapping Workdesk cards are skipped when a fresher real-time Inbox task already covers them,
 *   while attaching `workdeskTaskId` onto the surviving real-time row for traceability.
 * - Repositories ignored inside Workdesk are hidden consistently across both sources.
 * - Honors persisted Workdesk task filters (`ownerMode`, `groups`, `repos`, `repoQuery`, `severity`).
 */
export function mergeWorkdeskIntoRepoInbox(params: {
  realtimeTasks: readonly RepoInboxTask[]
  store?: WorkdeskStoreData | null
  agentTasks?: readonly WorkdeskAgentTask[]
  ignoredTargets?: readonly WorkdeskIgnoredTarget[]
  repo: string
  displayPath?: string
  taskFilter?: WorkdeskTaskFilterState
  projectGroup?: string
  branches?: readonly GitBranch[]
  gitUser?: { name?: string; email?: string }
  currentTeamUsername?: string
  repoHasMyActivity?: boolean
}): RepoInboxTask[] {
  const {
    realtimeTasks,
    store,
    agentTasks = [],
    ignoredTargets = [],
    repo,
    displayPath,
    taskFilter = DEFAULT_WORKDESK_TASK_FILTER,
    projectGroup,
    branches = [],
    gitUser,
    currentTeamUsername,
    repoHasMyActivity = true,
  } = params
  const effectiveIgnored = store?.ignoredTargets?.length ? [...store.ignoredTargets, ...ignoredTargets] : ignoredTargets
  const repoAlias = extractAliasFromRepo(repo, displayPath)
  const filterActive = isWorkdeskTaskFilterActive(taskFilter)

  if (filterActive) {
    if (taskFilter.groups.length > 0 && projectGroup) {
      const groupSet = new Set(taskFilter.groups.map((g) => g.toLowerCase()))
      if (!groupSet.has(projectGroup.toLowerCase())) return []
    }
    if (taskFilter.repos.length > 0) {
      const matchesSelectedRepo = taskFilter.repos.some((r) => matchesWorkdeskRepo({ repoId: r, repoAlias: r }, repo, displayPath))
      if (!matchesSelectedRepo) return []
    }
  }

  const self = buildSelfIdentitySet([{ name: gitUser?.name, email: gitUser?.email, username: currentTeamUsername }, ...parseIdentityAliasEntries(taskFilter.selfAliases)])
  const selectedAuthors = getNormalizedSelectedAuthors(taskFilter)
  const includeMineWithAuthors = Boolean(taskFilter.includeMine)
  const queryNeedle = filterActive ? taskFilter.repoQuery.trim().toLowerCase() : ''

  // 1. Filter real-time tasks ignored in Workdesk and annotate canonical Workdesk task IDs
  const coveredWorkdeskIds = new Set<string>()
  const merged: RepoInboxTask[] = []

  for (const task of realtimeTasks) {
    const canonicalId = task.workdeskTaskId || resolveWorkdeskTaskIdForInboxKind(task.kind)
    if (canonicalId && isWorkdeskTargetIgnoredInList(effectiveIgnored, canonicalId, repo, repoAlias)) {
      continue
    }
    if (canonicalId) {
      coveredWorkdeskIds.add(canonicalId)
    }
    if (filterActive) {
      if (!matchesInboxSeverity(task.severity, taskFilter.severity)) continue
      if (!matchesRealtimeTaskOwner({ task, filter: taskFilter, branches, self, repoHasMyActivity })) continue
      if (queryNeedle) {
        const hay = `${repoAlias} ${projectGroup || ''} ${task.branchName || ''} ${task.title} ${task.detail} ${task.meta?.ownerLabel || ''}`.toLowerCase()
        if (!hay.includes(queryNeedle)) continue
      }
    }
    merged.push({
      ...task,
      source: task.source || 'git',
      ...(canonicalId ? { workdeskTaskId: canonicalId } : {}),
    })
  }

  // 2. Project active Workdesk rule cards scoped to this repository
  if (store?.cards && Array.isArray(store.cards)) {
    const allItems = Array.isArray(store.items) ? store.items : []
    const itemsById = new Map<string, WorkItem>(allItems.map((item) => [item.id, item]))
    const repoItems = allItems.filter((item) => matchesWorkdeskRepo(item, repo, displayPath))

    for (const card of store.cards) {
      if (card.hidden || card.state === 'archived' || card.state === 'completed') continue
      if (coveredWorkdeskIds.has(card.id)) continue
      if (isWorkdeskTargetIgnoredInList(effectiveIgnored, card.id, repo, repoAlias)) continue

      const matchedItems = card.itemIds.map((id) => itemsById.get(id)).filter((item): item is WorkItem => Boolean(item && matchesWorkdeskRepo(item, repo, displayPath)))
      const rawEffectiveItems = matchedItems.length > 0 ? matchedItems : card.itemIds.length === 0 ? [] : repoItems.filter((item) => item.cardId === card.id)
      const effectiveItems = filterActive
        ? rawEffectiveItems.filter((item) => {
            const s = mapWorkItemSeverity(item.state)
            if (!matchesInboxSeverity(s, taskFilter.severity)) return false
            const author = typeof item.meta?.author === 'string' ? item.meta.author : undefined
            const authorEmail = typeof item.meta?.authorEmail === 'string' ? item.meta.authorEmail : undefined
            if (queryNeedle) {
              const hay = `${repoAlias} ${projectGroup || ''} ${item.name} ${item.summary} ${author || ''}`.toLowerCase()
              if (!hay.includes(queryNeedle)) return false
            }
            if (taskFilter.ownerMode === 'mine' && selectedAuthors.length === 0) {
              if (item.meta?.isRepoSharedTask === true) return repoHasMyActivity
              if (item.meta?.isLocalSelfOwned === true) return true
              if ((author || authorEmail) && self.hasIdentity) return matchesAuthorIdentity({ author, authorEmail }, self)
              if (typeof item.meta?.isMine === 'boolean') return item.meta.isMine
              return repoHasMyActivity
            }
            if (taskFilter.ownerMode === 'others') {
              if (item.meta?.isRepoSharedTask === true || item.meta?.isLocalSelfOwned === true) return false
              if (author || authorEmail) return self.hasIdentity ? !matchesAuthorIdentity({ author, authorEmail }, self) : item.meta?.isMine === false
              return item.meta?.isMine === false
            }
            if (selectedAuthors.length > 0) {
              if (includeMineWithAuthors) {
                if (item.meta?.isRepoSharedTask === true && repoHasMyActivity) return true
                if (item.meta?.isLocalSelfOwned === true) return true
                if ((author || authorEmail) && self.hasIdentity && matchesAuthorIdentity({ author, authorEmail }, self)) return true
              }
              return Boolean((author || authorEmail) && selectedAuthors.some((key) => matchesSpecificAuthorKey(author, authorEmail, key)))
            }
            return true
          })
        : rawEffectiveItems
      if (effectiveItems.length === 0) continue

      let topSeverity: RepoInboxSeverity = 'neutral'
      for (const item of effectiveItems) {
        const s = mapWorkItemSeverity(item.state)
        if (severityRank(s) > severityRank(topSeverity)) topSeverity = s
      }

      const firstItem = effectiveItems[0]
      const priorityBase = topSeverity === 'fail' ? 1850 : topSeverity === 'warn' ? 1150 : 650

      merged.push({
        id: `inbox:workdesk:rule:${card.id}`,
        kind: 'workdesk_rule',
        source: card.categorySource === 'agent' ? 'agent' : 'rule',
        severity: topSeverity,
        priorityScore: priorityBase + Math.min(effectiveItems.length, 50),
        title: card.title,
        detail: firstItem?.summary || card.summary,
        countLabel: effectiveItems.length > 1 ? String(effectiveItems.length) : undefined,
        workdeskTaskId: card.id,
        meta: {
          workdeskCardTitle: card.title,
          workdeskItemCount: effectiveItems.length,
          workdeskState: card.state,
          workdeskCategory: card.categoryId,
          matchSummary: firstItem?.name ? `${firstItem.name}: ${firstItem.summary}` : card.summary,
          issuePaths: firstItem?.paths?.slice(0, 4),
        },
      })
    }
  }

  // 3. Project enabled Workdesk Agent Watch task matches scoped to this repository
  for (const task of agentTasks) {
    if (!task.enabled) continue
    if (isWorkdeskTargetIgnoredInList(effectiveIgnored, task.id, repo, repoAlias)) continue
    const rawMatches = (task.lastResults || []).filter((m) => matchesWorkdeskRepo(m, repo, displayPath))
    const matches = filterActive
      ? rawMatches.filter((m) => {
          const s = mapMatchSeverity(m.severity)
          if (!matchesInboxSeverity(s, taskFilter.severity)) return false
          if (queryNeedle) {
            const hay = `${repoAlias} ${projectGroup || ''} ${m.branch || ''} ${m.summary} ${m.author || ''}`.toLowerCase()
            if (!hay.includes(queryNeedle)) return false
          }
          if (taskFilter.ownerMode === 'mine' && selectedAuthors.length === 0) {
            if ((m.author || m.authorEmail) && self.hasIdentity) return matchesAuthorIdentity({ author: m.author, authorEmail: m.authorEmail }, self)
            if (typeof m.isMine === 'boolean') return m.isMine
            return repoHasMyActivity
          }
          if (taskFilter.ownerMode === 'others') {
            if (m.author || m.authorEmail) return self.hasIdentity ? !matchesAuthorIdentity({ author: m.author, authorEmail: m.authorEmail }, self) : m.isMine === false
            return m.isMine === false
          }
          if (selectedAuthors.length > 0) {
            if (includeMineWithAuthors && (m.author || m.authorEmail) && self.hasIdentity && matchesAuthorIdentity({ author: m.author, authorEmail: m.authorEmail }, self)) {
              return true
            }
            return Boolean((m.author || m.authorEmail) && selectedAuthors.some((key) => matchesSpecificAuthorKey(m.author, m.authorEmail, key)))
          }
          return true
        })
      : rawMatches
    if (matches.length === 0) continue

    let topSeverity: RepoInboxSeverity = 'accent'
    let topMatch = matches[0]
    for (const m of matches) {
      const s = mapMatchSeverity(m.severity)
      if (severityRank(s) > severityRank(topSeverity)) {
        topSeverity = s
        topMatch = m
      }
    }

    const priorityBase = topSeverity === 'fail' ? 2050 : topSeverity === 'warn' ? 1250 : 880
    merged.push({
      id: `inbox:workdesk:agent:${task.id}`,
      kind: 'workdesk_agent',
      source: 'agent',
      severity: topSeverity,
      priorityScore: priorityBase + Math.min(matches.length, 50),
      title: task.title,
      detail: topMatch.summary,
      countLabel: matches.length > 1 ? String(matches.length) : undefined,
      branchName: topMatch.branch,
      workdeskTaskId: task.id,
      meta: {
        workdeskCardTitle: task.title,
        workdeskItemCount: matches.length,
        workdeskCategory: task.category,
        matchSummary: topMatch.summary,
        issuePaths: topMatch.paths?.slice(0, 4),
        lastCommitSubject: topMatch.summary,
      },
    })
  }

  return merged.sort((a, b) => b.priorityScore - a.priorityScore || a.id.localeCompare(b.id))
}
