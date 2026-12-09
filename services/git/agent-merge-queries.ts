import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { matchesBranchPattern, type SuggestedBranchPrefix, summarizeAvailableBranchPrefixes } from '@/lib/agent/branch-pattern-matcher'

import { resolveGitRepo } from './read'

const execFileAsync = promisify(execFile)

export type EvidenceGrade = 'Fact' | 'Derived' | 'Hypothesis'

export interface SpotlightTarget {
  hash: string
  shortHash: string
  role: 'primary' | 'related' | 'candidate'
  evidenceGrade: EvidenceGrade
  reason: string
  subject?: string
  author?: string
  date?: string
}

export interface MergeCommitNode {
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
  parents: string[]
  targetRef?: string
  mergedBranch?: string
}

export interface TodayMergesResult {
  targetBranch?: string
  resolvedTargetBranch?: string
  totalMerges: number
  merges: MergeCommitNode[]
  summary?: string
  spotlightTargets: SpotlightTarget[]
}

export interface GetUnmergedBranchesParams {
  repo?: string
  targetBranch?: string
  includeRemote?: boolean
}

export interface GetMergedBranchesParams extends GetUnmergedBranchesParams {
  limit?: number
  query?: string
  prefix?: string
  author?: string
  sortBy?: 'name' | 'recent'
  includeMergeCommits?: boolean
}

export interface BranchCommitSummary {
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
}

export interface UnmergedBranchItem {
  name: string
  isRemote: boolean
  unmergedCommitsCount: number
  latestCommit?: BranchCommitSummary
}

export interface MergedBranchItem {
  name: string
  isRemote: boolean
  latestCommit?: BranchCommitSummary
  mergeCommit?: {
    hash: string
    shortHash: string
    subject: string
    author: string
    date: string
    targetRef?: string
  }
}

export interface UnmergedBranchesResult {
  targetBranch: string
  resolvedTargetBranch: string
  totalUnmergedCount: number
  localUnmergedCount: number
  remoteUnmergedCount: number
  unmergedBranches: UnmergedBranchItem[]
  summary: string
  spotlightTargets: SpotlightTarget[]
}

export interface MergedBranchesResult {
  targetBranch: string
  resolvedTargetBranch: string
  targetIsRemote: boolean
  remoteTargetRef?: string
  originAheadBy?: number
  mergedIntoRemoteTarget?: boolean
  sortBy?: 'name' | 'recent'
  filtered?: boolean
  limitUsed?: number
  totalMergedCount: number
  localMergedCount: number
  remoteMergedCount: number
  returnedCount: number
  truncated: boolean
  localMergedBranches: string[]
  cleanupEligibleLocalBranches: string[]
  mergedBranches: MergedBranchItem[]
  recentMerges?: MergeCommitNode[]
  summary: string
  spotlightTargets: SpotlightTarget[]
}

interface MergedRefEntry {
  name: string
  isRemote: boolean
  latestCommit?: BranchCommitSummary
  sortTimestampMs: number
}

const PROTECTED_CLEANUP_BRANCHES = new Set(['master', 'main', 'develop'])

async function gitExec(repo: string, args: string[]): Promise<string> {
  const resolvedRepo = await resolveGitRepo(repo)
  const { stdout } = await execFileAsync('git', ['-C', resolvedRepo, ...args], {
    maxBuffer: 8 * 1024 * 1024,
    timeout: 20000,
    encoding: 'utf8',
  })
  return stdout.trim()
}

export function cleanBranchName(name?: string): string {
  if (!name) return ''
  let cleaned = name
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .trim()
  cleaned = cleaned.replace(/(?:分支|branch)$/i, '').trim()
  return cleaned
}

/** Extracts the source branch name from standard Git / GitLab / GitHub merge commit subjects. */
export function parseMergedBranchFromSubject(subject: string): string | undefined {
  const text = subject.trim()
  if (!text) return undefined
  const branchMatch = text.match(/^Merge\s+(?:remote-tracking\s+)?branch\s+['"]([^'"]+)['"](?:\s+into\s+['"]?[^'"]+['"]?)?/i)
  if (branchMatch?.[1]) {
    return branchMatch[1].replace(/^refs\/(?:heads|remotes)\//, '').trim()
  }
  const prMatch = text.match(/^Merge\s+pull\s+request\s+#\d+\s+from\s+([^\s]+)/i)
  if (prMatch?.[1]) {
    return prMatch[1].trim()
  }
  return undefined
}

export class TargetBranchNotFoundError extends Error {
  readonly code: 'target_branch_not_found' | 'source_branch_not_found'
  readonly requestedTarget: string
  readonly matchingBranches: string[]
  readonly availableBranches: string[]
  readonly suggestedPrefixes: SuggestedBranchPrefix[]

  constructor(params: {
    code?: 'target_branch_not_found' | 'source_branch_not_found'
    requestedTarget: string
    matchingBranches: string[]
    availableBranches?: string[]
    suggestedPrefixes: SuggestedBranchPrefix[]
    message: string
  }) {
    super(params.message)
    this.name = 'TargetBranchNotFoundError'
    this.code = params.code ?? 'target_branch_not_found'
    this.requestedTarget = params.requestedTarget
    this.matchingBranches = params.matchingBranches
    this.availableBranches = params.availableBranches ?? params.matchingBranches
    this.suggestedPrefixes = params.suggestedPrefixes
  }
}

async function collectBranchDiscovery(
  repo: string,
  needle: string
): Promise<{ matchingBranches: string[]; availableBranches: string[]; suggestedPrefixes: SuggestedBranchPrefix[] }> {
  const refsRaw = await gitExec(repo, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(refname:short)', 'refs/heads', 'refs/remotes']).catch(() => '')
  const entries: Array<{ name: string; kind: 'local' | 'remote'; remote?: string }> = []
  for (const line of refsRaw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const [fullRef = '', shortName = ''] = trimmed.split('\t')
    if (!shortName || shortName.endsWith('/HEAD')) continue
    if (fullRef.startsWith('refs/remotes/')) {
      const slash = shortName.indexOf('/')
      entries.push({ name: shortName, kind: 'remote', remote: slash >= 0 ? shortName.slice(0, slash) : undefined })
    } else {
      entries.push({ name: shortName, kind: 'local' })
    }
  }
  const allNames = entries.map((e) => e.name)
  const lowerNeedle = needle.toLowerCase()
  let matchingBranches: string[]
  if (!lowerNeedle) {
    matchingBranches = allNames.slice(0, 30)
  } else {
    const directMatches = entries.filter((entry) => entry.name.toLowerCase().includes(lowerNeedle) || matchesBranchPattern(entry, needle)).map((entry) => entry.name)
    if (directMatches.length > 0) {
      matchingBranches = directMatches.slice(0, 30)
    } else {
      const tokens = needle
        .split(/[/*?,|\s_-]+/)
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part.length >= 2)
      matchingBranches = tokens.length > 0 ? allNames.filter((name) => tokens.some((token) => name.toLowerCase().includes(token))).slice(0, 30) : []
    }
  }
  const availableBranches = Array.from(new Set([...matchingBranches, ...allNames])).slice(0, 1000)
  const suggestedPrefixes = summarizeAvailableBranchPrefixes(entries)
  return { matchingBranches, availableBranches, suggestedPrefixes }
}

/**
 * Resolves an explicit branch reference against available local and remote refs.
 * Requires an explicit non-empty candidate (no silent fallback to main/master); on a miss,
 * throws `TargetBranchNotFoundError` with matching refs and prefixes for recovery or user confirmation.
 */
export async function resolveTargetBranch(repo: string, candidate?: string, role: 'target' | 'source' = 'target'): Promise<string> {
  const cleaned = cleanBranchName(candidate)
  const errorCode = role === 'source' ? 'source_branch_not_found' : 'target_branch_not_found'
  const label = role === 'source' ? 'Source branch' : 'Target branch'
  if (cleaned) {
    try {
      await gitExec(repo, ['rev-parse', '--verify', cleaned])
      return cleaned
    } catch {}

    for (const alt of [cleaned.toLowerCase(), cleaned.toUpperCase()]) {
      try {
        await gitExec(repo, ['rev-parse', '--verify', alt])
        return alt
      } catch {}
    }

    if (/^master$/i.test(cleaned)) {
      for (const alt of ['main', 'origin/main', 'origin/master']) {
        try {
          await gitExec(repo, ['rev-parse', '--verify', alt])
          return alt
        } catch {}
      }
    } else if (/^main$/i.test(cleaned)) {
      for (const alt of ['master', 'origin/master', 'origin/main']) {
        try {
          await gitExec(repo, ['rev-parse', '--verify', alt])
          return alt
        } catch {}
      }
    }

    for (const remoteAlt of [`origin/${cleaned}`, `origin/${cleaned.toLowerCase()}`, `origin/${cleaned.toUpperCase()}`]) {
      try {
        await gitExec(repo, ['rev-parse', '--verify', remoteAlt])
        return remoteAlt
      } catch {}
    }

    // Resolve mixed-case branch names case-insensitively via for-each-ref (critical on case-sensitive Linux/ext4)
    const cleanedLower = cleaned.toLowerCase()
    const rawRefs = await gitExec(repo, ['for-each-ref', 'refs/heads', 'refs/remotes', '--format=%(refname)%00%(refname:lstrip=2)']).catch(() => '')
    const refEntries = rawRefs
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [fullRef, shortName] = line.split('\0')
        return { fullRef: fullRef || '', shortName: shortName || '' }
      })
      .filter((entry) => entry.fullRef && entry.shortName && !entry.fullRef.endsWith('/HEAD'))

    const caseMatchedLocal = refEntries.find((entry) => entry.fullRef.startsWith('refs/heads/') && entry.shortName.toLowerCase() === cleanedLower)
    if (caseMatchedLocal) return caseMatchedLocal.shortName

    const caseMatchedRemote = refEntries.find(
      (entry) => entry.fullRef.startsWith('refs/remotes/') && (entry.shortName.toLowerCase() === cleanedLower || entry.shortName.toLowerCase() === `origin/${cleanedLower}`)
    )
    if (caseMatchedRemote) return caseMatchedRemote.shortName

    const { matchingBranches, availableBranches, suggestedPrefixes } = await collectBranchDiscovery(repo, cleaned)
    if (matchingBranches.length > 0) {
      throw new TargetBranchNotFoundError({
        code: errorCode,
        requestedTarget: cleaned,
        matchingBranches,
        availableBranches,
        suggestedPrefixes,
        message: `${label} "${cleaned}" does not exist. Matching branches: ${matchingBranches.slice(0, 12).join(', ')}. Use an exact ref name or yggit_audit_branches(kind="all", patterns=["*${cleaned}*"], containsBranch=...) to inspect multiple matching branches.`,
      })
    }
    const prefixHint = suggestedPrefixes.length > 0 ? ` Available prefixes: ${suggestedPrefixes.map((p) => p.prefix).join(', ')}.` : ''
    throw new TargetBranchNotFoundError({
      code: errorCode,
      requestedTarget: cleaned,
      matchingBranches: [],
      availableBranches,
      suggestedPrefixes,
      message: `${label} "${cleaned}" does not exist in this repository.${prefixHint}`,
    })
  }

  const { matchingBranches, availableBranches, suggestedPrefixes } = await collectBranchDiscovery(repo, '')
  throw new TargetBranchNotFoundError({
    code: errorCode,
    requestedTarget: '',
    matchingBranches,
    availableBranches,
    suggestedPrefixes,
    message: `${label} is required. Confirm an exact branch name before querying.${matchingBranches.length > 0 ? ` Available branches: ${matchingBranches.slice(0, 8).join(', ')}.` : ''}`,
  })
}

async function resolveTargetRemoteStatus(repo: string, resolvedTarget: string): Promise<{ targetIsRemote: boolean; remoteTargetRef?: string; originAheadBy?: number }> {
  if (resolvedTarget.startsWith('origin/') || resolvedTarget.startsWith('refs/remotes/')) {
    return { targetIsRemote: true, remoteTargetRef: resolvedTarget.replace(/^refs\/remotes\//, '') }
  }
  const remoteCandidate = `origin/${resolvedTarget}`
  try {
    await gitExec(repo, ['rev-parse', '--verify', `refs/remotes/${remoteCandidate}`])
  } catch {
    return { targetIsRemote: false }
  }
  try {
    const counts = await gitExec(repo, ['rev-list', '--left-right', '--count', `${resolvedTarget}...${remoteCandidate}`])
    const parts = counts.trim().split(/\s+/)
    const rightCount = parseInt(parts[1] || '0', 10)
    return {
      targetIsRemote: false,
      remoteTargetRef: remoteCandidate,
      originAheadBy: Number.isFinite(rightCount) ? rightCount : 0,
    }
  } catch {
    return { targetIsRemote: false, remoteTargetRef: remoteCandidate }
  }
}

async function resolveLatestCommitSummary(repo: string, refName: string): Promise<BranchCommitSummary | undefined> {
  try {
    const rawMeta = await gitExec(repo, ['log', '-1', '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad', '--date=iso', refName])
    if (!rawMeta) return undefined
    const [hash, shortHash, subject, author, date] = rawMeta.split('\x1f')
    return {
      hash: hash || '',
      shortHash: shortHash || '',
      subject: subject || '',
      author: author || '',
      date: date || '',
    }
  } catch {
    return undefined
  }
}

function stripRemotePrefix(name: string, isRemote: boolean): string {
  if (!isRemote) return name
  const idx = name.indexOf('/')
  return idx >= 0 ? name.slice(idx + 1) : name
}

function parseTimestampMs(dateStr?: string): number {
  if (!dateStr) return 0
  const ts = Date.parse(dateStr)
  return Number.isFinite(ts) ? ts : 0
}

/** Lists merge commit nodes on a specific branch ref (or across HEAD when ref is omitted). */
export async function listRecentMergeCommits(
  repo: string,
  targetRef?: string,
  options?: { maxCount?: number; since?: string; query?: string; author?: string; firstParent?: boolean }
): Promise<MergeCommitNode[]> {
  const safeMax = Number.isFinite(options?.maxCount) && (options?.maxCount ?? 0) > 0 ? Math.min(Math.floor(options!.maxCount!), 100) : 20
  const args = ['log', '--merges']
  if (options?.firstParent && targetRef) {
    args.push('--first-parent')
  }
  if (options?.since) {
    args.push(`--since=${options.since}`)
  }
  if (options?.author) {
    args.push(`--author=${options.author}`)
  }
  if (options?.query) {
    args.push(`--grep=${options.query}`, '-i')
  }
  args.push('--pretty=format:%H%x1f%h%x1f%an%x1f%ad%x1f%s%x1f%P', '--date=iso', '-n', String(safeMax))
  if (targetRef) {
    args.push(targetRef)
  }

  const raw = await gitExec(repo, args).catch(() => '')
  if (!raw) return []

  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, shortHash, author, date, subject, parents] = line.split('\x1f')
      const cleanSubject = subject || ''
      return {
        hash: hash || '',
        shortHash: shortHash || '',
        author: author || '',
        date: date || '',
        subject: cleanSubject,
        parents: (parents || '').split(' ').filter(Boolean),
        ...(targetRef ? { targetRef } : {}),
        mergedBranch: parseMergedBranchFromSubject(cleanSubject),
      }
    })
}

async function listUnmergedBranchRefs(repo: string, resolvedTarget: string, includeRemote: boolean): Promise<Array<{ name: string; isRemote: boolean }>> {
  const localRaw = await gitExec(repo, ['branch', '--no-merged', resolvedTarget]).catch(() => '')
  const localNames = localRaw
    .split('\n')
    .map((l) => l.replace(/^[*+\s]+/, '').trim())
    .filter((b) => Boolean(b) && b !== resolvedTarget && !b.startsWith('(HEAD detached'))

  let remoteNames: string[] = []
  if (includeRemote) {
    const remoteRaw = await gitExec(repo, ['branch', '-r', '--no-merged', resolvedTarget]).catch(() => '')
    remoteNames = remoteRaw
      .split('\n')
      .map((l) => l.replace(/^[*+\s]+/, '').trim())
      .filter((b) => Boolean(b) && !b.includes('->') && !b.endsWith('/HEAD') && b !== resolvedTarget && b !== `origin/${resolvedTarget}`)
  }

  return [...localNames.map((name) => ({ name, isRemote: false })), ...remoteNames.map((name) => ({ name, isRemote: true }))]
}

async function listMergedRefsWithMeta(repo: string, resolvedTarget: string, includeRemote: boolean): Promise<MergedRefEntry[]> {
  const scopes = includeRemote ? ['refs/heads', 'refs/remotes'] : ['refs/heads']
  const format = '%(refname)%00%(refname:short)%00%(objectname)%00%(objectname:short)%00%(subject)%00%(authorname)%00%(committerdate:iso)%00%(symref)'
  const normalizedTarget = resolvedTarget.replace(/^refs\/(?:heads|remotes)\//, '')

  const raw = await gitExec(repo, ['for-each-ref', `--merged=${resolvedTarget}`, `--format=${format}`, ...scopes]).catch(() => '')
  if (!raw) return []

  const localEntries: MergedRefEntry[] = []
  const remoteEntries: MergedRefEntry[] = []

  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    const [refname = '', shortName = '', hash = '', shortHash = '', subject = '', author = '', date = '', symref = ''] = line.split('\0')
    if (!shortName || symref.trim() || refname.endsWith('/HEAD') || shortName.endsWith('/HEAD')) continue
    if (shortName === normalizedTarget || shortName === `origin/${normalizedTarget}`) continue

    const isRemote = refname.startsWith('refs/remotes/')
    const entry: MergedRefEntry = {
      name: shortName,
      isRemote,
      latestCommit: hash
        ? {
            hash,
            shortHash: shortHash || hash.slice(0, 7),
            subject,
            author,
            date,
          }
        : undefined,
      sortTimestampMs: parseTimestampMs(date),
    }

    if (isRemote) {
      remoteEntries.push(entry)
    } else {
      localEntries.push(entry)
    }
  }

  return [...localEntries, ...remoteEntries]
}

function matchesMergeCommitFilter(commit: MergeCommitNode, prefix: string, author: string, query: string): boolean {
  if (prefix) {
    const bare = (commit.mergedBranch || '').replace(/^origin\//, '').toLowerCase()
    const raw = (commit.mergedBranch || '').toLowerCase()
    if (!bare.startsWith(prefix) && !raw.startsWith(prefix)) return false
  }
  if (author && !commit.author.toLowerCase().includes(author)) return false
  if (query) {
    const hay = `${commit.mergedBranch || ''} ${commit.subject} ${commit.author}`.toLowerCase()
    if (!hay.includes(query)) return false
  }
  return true
}

function matchesMergedBranchFilter(item: MergedBranchItem, prefix: string, author: string, query: string): boolean {
  if (prefix) {
    const bare = stripRemotePrefix(item.name, item.isRemote).toLowerCase()
    if (!item.name.toLowerCase().startsWith(prefix) && !bare.startsWith(prefix)) return false
  }
  if (author) {
    const hay = `${item.latestCommit?.author || ''} ${item.mergeCommit?.author || ''}`.toLowerCase()
    if (!hay.includes(author)) return false
  }
  if (query) {
    const hay =
      `${item.name} ${item.latestCommit?.subject || ''} ${item.latestCommit?.author || ''} ${item.mergeCommit?.subject || ''} ${item.mergeCommit?.author || ''}`.toLowerCase()
    if (!hay.includes(query)) return false
  }
  return true
}

function buildMergeSpotlightTargets(merges: MergeCommitNode[]): SpotlightTarget[] {
  return merges.slice(0, 10).map((m, idx) => ({
    hash: m.hash,
    shortHash: m.shortHash,
    role: idx === 0 ? 'primary' : 'related',
    evidenceGrade: 'Fact',
    reason: m.targetRef ? `合入节点（${m.targetRef}，${m.date}）：${m.subject}` : `Merge commit recorded on ${m.date}: ${m.subject}`,
    subject: m.subject,
    author: m.author,
    date: m.date,
  }))
}

/**
 * Returns merge commits created today, or recent merges on a target branch (including ahead remote ref).
 */
export async function getTodayMerges(params: {
  repo?: string
  since?: string
  targetBranch?: string
  maxCount?: number
  query?: string
  author?: string
}): Promise<TodayMergesResult> {
  const { repo = '', since, targetBranch, maxCount, query, author } = params

  try {
    if (targetBranch?.trim()) {
      const resolvedTarget = await resolveTargetBranch(repo, targetBranch)
      const remoteStatus = await resolveTargetRemoteStatus(repo, resolvedTarget)
      const safeMax = Number.isFinite(maxCount) && (maxCount ?? 0) > 0 ? Math.min(Math.floor(maxCount!), 100) : 20

      const [localMerges, remoteMerges] = await Promise.all([
        listRecentMergeCommits(repo, resolvedTarget, { maxCount: safeMax, since, query, author, firstParent: true }),
        !remoteStatus.targetIsRemote && remoteStatus.remoteTargetRef && (remoteStatus.originAheadBy ?? 0) > 0
          ? listRecentMergeCommits(repo, remoteStatus.remoteTargetRef, { maxCount: Math.min(safeMax, 15), since, query, author, firstParent: true })
          : Promise.resolve([]),
      ])

      const byHash = new Map<string, MergeCommitNode>()
      for (const m of [...remoteMerges, ...localMerges]) {
        if (!byHash.has(m.hash)) {
          byHash.set(m.hash, m)
        }
      }
      const merges = Array.from(byHash.values())
        .sort((a, b) => parseTimestampMs(b.date) - parseTimestampMs(a.date))
        .slice(0, safeMax)

      const spotlightTargets = buildMergeSpotlightTargets(merges)
      const summary =
        merges.length === 0
          ? `未在 ${resolvedTarget} 上找到匹配的合并记录。`
          : `在 ${resolvedTarget}${remoteStatus.originAheadBy ? `（及领先 ${remoteStatus.originAheadBy} 个提交的 ${remoteStatus.remoteTargetRef}）` : ''} 上共找到 ${merges.length} 条近期合并节点，最新：${merges
              .slice(0, 3)
              .map((m) => `[${m.shortHash}] ${m.mergedBranch ? `${m.mergedBranch} — ` : ''}${m.subject} (${m.author}, ${m.date}${m.targetRef ? `, ${m.targetRef}` : ''})`)
              .join('；')}。`

      return {
        targetBranch,
        resolvedTargetBranch: resolvedTarget,
        totalMerges: merges.length,
        merges,
        summary,
        spotlightTargets,
      }
    }

    const effectiveSince = since || 'midnight'
    const merges = await listRecentMergeCommits(repo, undefined, {
      maxCount: maxCount ?? 50,
      since: effectiveSince,
      query,
      author,
    })

    return {
      totalMerges: merges.length,
      merges,
      spotlightTargets: buildMergeSpotlightTargets(merges),
    }
  } catch (err) {
    if (err instanceof TargetBranchNotFoundError) throw err
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to get merges: ${msg}`)
  }
}

export async function getGitUnmergedBranches(params: GetUnmergedBranchesParams): Promise<UnmergedBranchesResult> {
  const { repo = '', targetBranch, includeRemote = true } = params
  const resolvedTarget = await resolveTargetBranch(repo, targetBranch)

  try {
    const allBranchEntries = await listUnmergedBranchRefs(repo, resolvedTarget, includeRemote)

    const unmergedBranches: UnmergedBranchItem[] = []
    const spotlightTargets: SpotlightTarget[] = []

    for (const item of allBranchEntries) {
      const countRaw = await gitExec(repo, ['rev-list', '--count', `${resolvedTarget}..${item.name}`]).catch(() => '0')
      const unmergedCommitsCount = parseInt(countRaw, 10) || 0
      const latestCommit = await resolveLatestCommitSummary(repo, item.name)

      unmergedBranches.push({
        name: item.name,
        isRemote: item.isRemote,
        unmergedCommitsCount,
        latestCommit,
      })

      if (latestCommit?.hash) {
        spotlightTargets.push({
          hash: latestCommit.hash,
          shortHash: latestCommit.shortHash,
          role: 'candidate',
          evidenceGrade: 'Fact',
          reason: `未合并分支 ${item.name}（领先 ${resolvedTarget} ${unmergedCommitsCount} 个提交）`,
          subject: latestCommit.subject,
          author: latestCommit.author,
          date: latestCommit.date,
        })
      }
    }

    const localUnmergedCount = unmergedBranches.filter((b) => !b.isRemote).length
    const remoteUnmergedCount = unmergedBranches.filter((b) => b.isRemote).length
    const totalUnmergedCount = unmergedBranches.length

    let summary = ''
    if (totalUnmergedCount === 0) {
      summary = `所有分支均已合并到 ${resolvedTarget}，当前没有未合并的分支。`
    } else {
      const branchSummaryList = unmergedBranches.map((b) => `${b.name}（领先 ${b.unmergedCommitsCount} 个提交）`).join('、')
      summary = `当前共有 ${totalUnmergedCount} 个分支尚未合并到 ${resolvedTarget}（本地 ${localUnmergedCount} 个，远程 ${remoteUnmergedCount} 个）：${branchSummaryList}。`
    }

    return {
      targetBranch: targetBranch || resolvedTarget,
      resolvedTargetBranch: resolvedTarget,
      totalUnmergedCount,
      localUnmergedCount,
      remoteUnmergedCount,
      unmergedBranches,
      summary,
      spotlightTargets,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to check unmerged branches: ${msg}`)
  }
}

export async function getGitMergedBranches(params: GetMergedBranchesParams): Promise<MergedBranchesResult> {
  const { repo = '', targetBranch, includeRemote = true, limit, query, prefix, author, sortBy, includeMergeCommits } = params
  const resolvedTarget = await resolveTargetBranch(repo, targetBranch)

  try {
    const [rawEntries, remoteStatus] = await Promise.all([listMergedRefsWithMeta(repo, resolvedTarget, includeRemote), resolveTargetRemoteStatus(repo, resolvedTarget)])

    const [localMerges, remoteMerges] = await Promise.all([
      listRecentMergeCommits(repo, resolvedTarget, { maxCount: 25, firstParent: true }),
      !remoteStatus.targetIsRemote && remoteStatus.remoteTargetRef && (remoteStatus.originAheadBy ?? 0) > 0
        ? listRecentMergeCommits(repo, remoteStatus.remoteTargetRef, { maxCount: 15, firstParent: true })
        : Promise.resolve([]),
    ])

    const mergeByHash = new Map<string, MergeCommitNode>()
    for (const m of [...remoteMerges, ...localMerges]) {
      if (!mergeByHash.has(m.hash)) mergeByHash.set(m.hash, m)
    }
    const allRecentMerges = Array.from(mergeByHash.values()).sort((a, b) => parseTimestampMs(b.date) - parseTimestampMs(a.date))

    // Link each branch entry with its most recent merge commit on resolvedTarget / origin/<target>
    const enrichedItems: Array<{ item: MergedBranchItem; sortTimeMs: number }> = rawEntries.map((entry) => {
      const bareName = stripRemotePrefix(entry.name, entry.isRemote)
      const matchedMerge = allRecentMerges.find(
        (m) => m.mergedBranch && (m.mergedBranch === entry.name || m.mergedBranch === bareName || entry.name === `origin/${m.mergedBranch}`)
      )
      const mergeMs = matchedMerge ? parseTimestampMs(matchedMerge.date) : 0
      const item: MergedBranchItem = {
        name: entry.name,
        isRemote: entry.isRemote,
        latestCommit: entry.latestCommit,
        ...(matchedMerge
          ? {
              mergeCommit: {
                hash: matchedMerge.hash,
                shortHash: matchedMerge.shortHash,
                subject: matchedMerge.subject,
                author: matchedMerge.author,
                date: matchedMerge.date,
                targetRef: matchedMerge.targetRef,
              },
            }
          : {}),
      }
      return {
        item,
        sortTimeMs: Math.max(mergeMs, entry.sortTimestampMs),
      }
    })

    const cleanPrefix = prefix?.trim().toLowerCase() || ''
    const cleanAuthor = author?.trim().toLowerCase() || ''
    const cleanQuery = query?.trim().toLowerCase() || ''
    const hasFilters = Boolean(cleanPrefix || cleanAuthor || cleanQuery)

    const filteredItems = hasFilters ? enrichedItems.filter(({ item }) => matchesMergedBranchFilter(item, cleanPrefix, cleanAuthor, cleanQuery)) : enrichedItems
    const filteredRecentMerges = hasFilters ? allRecentMerges.filter((m) => matchesMergeCommitFilter(m, cleanPrefix, cleanAuthor, cleanQuery)) : allRecentMerges

    const explicitLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 2000) : undefined
    const effectiveSortBy: 'name' | 'recent' = sortBy === 'recent' || sortBy === 'name' ? sortBy : explicitLimit !== undefined || hasFilters ? 'recent' : 'name'

    const orderedItems =
      effectiveSortBy === 'recent'
        ? [...filteredItems].sort((a, b) => {
            if (b.sortTimeMs !== a.sortTimeMs) return b.sortTimeMs - a.sortTimeMs
            if (a.item.isRemote !== b.item.isRemote) return a.item.isRemote ? 1 : -1
            return a.item.name.localeCompare(b.item.name)
          })
        : filteredItems

    const allLocalEntries = orderedItems.filter(({ item }) => !item.isRemote).map(({ item }) => item)
    const allRemoteEntries = orderedItems.filter(({ item }) => item.isRemote).map(({ item }) => item)
    const allLocalNames = allLocalEntries.map((b) => b.name)
    const localMergedCount = allLocalEntries.length
    const remoteMergedCount = allRemoteEntries.length
    const totalMergedCount = orderedItems.length
    const safeLimit = explicitLimit ?? 50
    const visibleEntries = orderedItems.slice(0, safeLimit).map(({ item }) => item)
    const localMergedBranches = explicitLimit !== undefined ? visibleEntries.filter((b) => !b.isRemote).map((b) => b.name) : allLocalNames
    const cleanupEligibleLocalBranches = localMergedBranches.filter((name) => !PROTECTED_CLEANUP_BRANCHES.has(name.toLowerCase()))
    const truncated = totalMergedCount > visibleEntries.length

    let mergedIntoRemoteTarget = remoteStatus.targetIsRemote
    if (!mergedIntoRemoteTarget && remoteStatus.remoteTargetRef && allLocalNames.length > 0) {
      if ((remoteStatus.originAheadBy ?? 0) === 0) {
        const remoteMergedSet = new Set(
          (await gitExec(repo, ['branch', '--merged', remoteStatus.remoteTargetRef]).catch(() => ''))
            .split('\n')
            .map((l) => l.replace(/^[*+\s]+/, '').trim())
            .filter(Boolean)
        )
        mergedIntoRemoteTarget = remoteMergedSet.size > 0 && allLocalNames.every((name) => remoteMergedSet.has(name))
      } else {
        mergedIntoRemoteTarget = true
      }
    }

    const recentMergeLimit = explicitLimit !== undefined ? Math.min(explicitLimit, 15) : 15
    const recentMerges = filteredRecentMerges.slice(0, recentMergeLimit)
    const shouldSpotlight = effectiveSortBy === 'recent' || includeMergeCommits === true || explicitLimit !== undefined || hasFilters
    const spotlightTargets: SpotlightTarget[] = shouldSpotlight
      ? recentMerges.length > 0
        ? buildMergeSpotlightTargets(recentMerges)
        : visibleEntries
            .slice(0, Math.min(safeLimit, 5))
            .filter((b) => Boolean(b.latestCommit?.hash))
            .map((b, idx) => ({
              hash: b.latestCommit!.hash,
              shortHash: b.latestCommit!.shortHash,
              role: idx === 0 ? 'primary' : 'related',
              evidenceGrade: 'Fact',
              reason: `已合并分支 ${b.name} 最新提交（${b.latestCommit!.date}）：${b.latestCommit!.subject}`,
              subject: b.latestCommit!.subject,
              author: b.latestCommit!.author,
              date: b.latestCommit!.date,
            }))
      : []

    const remoteTargetNote = remoteStatus.remoteTargetRef
      ? remoteStatus.originAheadBy && remoteStatus.originAheadBy > 0
        ? `（远程 ${remoteStatus.remoteTargetRef} 领先本地 ${resolvedTarget} ${remoteStatus.originAheadBy} 个提交）`
        : mergedIntoRemoteTarget
          ? `（均已合并到远程 ${remoteStatus.remoteTargetRef}）`
          : ''
      : ''

    let summary = ''
    if (totalMergedCount === 0 && recentMerges.length === 0) {
      summary = hasFilters ? `未找到符合筛选条件的已合并到 ${resolvedTarget} 的分支或合并记录。` : `当前没有除 ${resolvedTarget} 以外已合并到 ${resolvedTarget} 的其他分支。`
    } else if (effectiveSortBy === 'recent' || explicitLimit !== undefined || hasFilters) {
      const mergeSummaryCap = Math.min(recentMerges.length, explicitLimit ?? 3)
      const mergeNodeText =
        mergeSummaryCap > 0
          ? `最近合并节点（共 ${filteredRecentMerges.length} 条，当前返回 ${recentMerges.length} 条）：${recentMerges
              .slice(0, mergeSummaryCap)
              .map((m) => `[${m.shortHash}] ${m.mergedBranch ? `${m.mergedBranch} -> ${m.targetRef || resolvedTarget}` : m.subject} (${m.author}, ${m.date})`)
              .join('；')}。`
          : ''
      const topBranchText =
        visibleEntries.length > 0
          ? `按近期排序前 ${visibleEntries.length} 个已合并分支（共 ${totalMergedCount} 个，本地 ${localMergedCount} / 远程 ${remoteMergedCount}）：${visibleEntries
              .map(
                (b) =>
                  `${b.name}${b.mergeCommit ? ` [合入节点 ${b.mergeCommit.shortHash}, ${b.mergeCommit.date}]` : b.latestCommit ? ` [${b.latestCommit.shortHash}, ${b.latestCommit.date}]` : ''}`
              )
              .join('、')}。`
          : ''
      summary = `${mergeNodeText}${topBranchText}${remoteTargetNote}`.trim()
    } else {
      const localPart = allLocalNames.length > 0 ? `本地已合并分支（${localMergedCount} 个）：${allLocalNames.join('、')}` : '本地已合并分支 0 个'
      const remotePreview = allRemoteEntries
        .slice(0, 10)
        .map((b) => b.name)
        .join('、')
      const remotePart = includeRemote
        ? remoteMergedCount > 0
          ? `；远程已合并分支（${remoteMergedCount} 个${remoteMergedCount > 10 ? '，部分示例' : ''}）：${remotePreview}`
          : '；远程已合并分支 0 个'
        : ''
      const mergePreview =
        recentMerges.length > 0
          ? `；最近合并节点：${recentMerges
              .slice(0, 3)
              .map((m) => `[${m.shortHash}] ${m.subject} (${m.author}, ${m.date})`)
              .join('；')}`
          : ''
      summary = `当前共有 ${totalMergedCount} 个分支已合并到 ${resolvedTarget}${remoteTargetNote}。${localPart}${remotePart}${truncated ? `；已返回前 ${visibleEntries.length} 个明细（详见 mergedBranches）` : ''}${mergePreview}。`
    }

    return {
      targetBranch: targetBranch || resolvedTarget,
      resolvedTargetBranch: resolvedTarget,
      targetIsRemote: remoteStatus.targetIsRemote,
      ...(remoteStatus.remoteTargetRef ? { remoteTargetRef: remoteStatus.remoteTargetRef } : {}),
      ...(typeof remoteStatus.originAheadBy === 'number' ? { originAheadBy: remoteStatus.originAheadBy } : {}),
      mergedIntoRemoteTarget,
      sortBy: effectiveSortBy,
      ...(hasFilters ? { filtered: true } : {}),
      ...(explicitLimit !== undefined ? { limitUsed: explicitLimit } : {}),
      totalMergedCount,
      localMergedCount,
      remoteMergedCount,
      returnedCount: visibleEntries.length,
      truncated,
      localMergedBranches,
      cleanupEligibleLocalBranches,
      mergedBranches: visibleEntries,
      ...(recentMerges.length > 0 ? { recentMerges } : {}),
      summary,
      spotlightTargets,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to check merged branches: ${msg}`)
  }
}
