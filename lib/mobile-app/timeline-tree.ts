import type { GitCommit, GitCommitChanges } from '@/lib/git/types'

import type { MobileFlaggedSignal } from './types'

export type MobileTimelineHazard = 'env_pollution' | 'collision' | 'revert' | null

export interface MobileTimelineMilestoneNode {
  kind: 'milestone'
  id: string
  hash: string
  shortHash: string
  nodeType: 'trunk' | 'merge' | 'ref' | 'revert'
  refs: string[]
  ticketIds: string[]
  sourceBranch?: string
  targetBranch?: string
  /** Optional raw merge label when source/target cannot be parsed cleanly. */
  label: string
  author: string
  date: string
  ageLabel: string
  hazard: MobileTimelineHazard
  hazardNote?: string
  hazardTitle?: string
  hazardReason?: string
  /** Compact directory/module tags (e.g. `domain/boot`, `page/blog`) — replaces commit messages. */
  modules: string[]
  /** Representative file paths used when jumping straight to evidence verifier. */
  topFiles: string[]
  fileCount: number
  isHead: boolean
  isPrimaryTip: boolean
}

export interface MobileTimelineFoldNode {
  kind: 'fold'
  id: string
  commits: GitCommit[]
  count: number
  shortRange: string
  authors: string[]
  modules: string[]
}

export type MobileTimelineNode = MobileTimelineMilestoneNode | MobileTimelineFoldNode

const TICKET_ID_RE = /\b([A-Z]{2,6}-\d{2,6})\b/g
const ENV_BRANCH_RE = /(?:^|\/)(stg|staging|test|qa|sandbox|sit|uat|pre|dev)(?:$|[-_/])/i
const REVERT_RE = /^\s*revert\b/i
const MERGE_BRANCH_RE = /merge\s+(?:remote-tracking\s+)?branch\s+['"]([^'"]+)['"](?:\s+into\s+['"]([^'"]+)['"])?/i
const MERGE_PR_RE = /merge\s+pull\s+request\s+#\d+\s+from\s+([^\s'"]+)/i

export function extractTicketIds(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of text.matchAll(TICKET_ID_RE)) {
    const id = match[1]?.toUpperCase()
    if (id && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out.slice(0, 2)
}

function parseMergeInfo(subject: string, primaryBranch: string): { source?: string; target?: string } {
  const branchMatch = subject.match(MERGE_BRANCH_RE)
  if (branchMatch) {
    return {
      source: branchMatch[1]?.replace(/^origin\//i, '').trim() || undefined,
      target: branchMatch[2]?.replace(/^origin\//i, '').trim() || primaryBranch,
    }
  }
  const prMatch = subject.match(MERGE_PR_RE)
  if (prMatch) {
    const raw = prMatch[1] || ''
    const slashIdx = raw.indexOf('/')
    return {
      source: (slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw).trim() || undefined,
      target: primaryBranch,
    }
  }
  return {}
}

function compactModuleTag(filePath: string): string {
  const clean = filePath.replace(/^\/+|\/+$/g, '')
  if (!clean) return 'root'
  const parts = clean.split('/').filter(Boolean)
  if (parts.length <= 1) return parts[0]!
  // Use up to two segments for meaningful domain/module context without cluttering 390px screens.
  if (parts.length === 2) return parts[0]!
  const seg1 = parts[0]!
  const seg2 = parts[1]!
  if (seg1 === 'src' || seg1 === 'app' || seg1 === 'packages' || seg1 === 'internal' || seg1 === 'domain') {
    return parts.length >= 3 && seg2 === 'internal' ? `${seg1}/${parts[2]}` : `${seg1}/${seg2}`
  }
  return `${seg1}/${seg2}`
}

function extractModulesAndFiles(paths: string[]): { modules: string[]; topFiles: string[]; fileCount: number } {
  const uniquePaths = [...new Set(paths.map((p) => p.trim()).filter(Boolean))]
  const moduleCounts = new Map<string, number>()
  for (const p of uniquePaths) {
    const mod = compactModuleTag(p)
    moduleCounts.set(mod, (moduleCounts.get(mod) ?? 0) + 1)
  }
  const modules = [...moduleCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([m]) => m)
  return {
    modules,
    topFiles: uniquePaths.slice(0, 3),
    fileCount: uniquePaths.length,
  }
}

function formatCompactAge(dateStr: string, nowMs: number): string {
  const ts = Date.parse(dateStr)
  if (!Number.isFinite(ts)) return ''
  const diffMin = Math.max(0, Math.round((nowMs - ts) / 60000))
  if (diffMin < 1) return 'now'
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDay = Math.round(diffHr / 24)
  if (diffDay < 30) return `${diffDay}d`
  return `${Math.round(diffDay / 30)}mo`
}

/**
 * Transform a flat Git commit log into a single-spine mobile topology tree.
 * Keeps branch tips, merges, reverts, and flagged commits visible using branch/module fingerprints
 * instead of noisy commit messages, and folds consecutive linear commits into expandable segments.
 */
export function buildMobileTimelineTree(params: {
  commits: GitCommit[]
  commitChangesByHash?: Record<string, GitCommitChanges>
  signals?: MobileFlaggedSignal[]
  primaryBranch: string
  headHash?: string
  nowMs?: number
}): MobileTimelineNode[] {
  const { commits, commitChangesByHash = {}, signals = [], primaryBranch, headHash, nowMs = Date.now() } = params
  if (commits.length === 0) return []

  const signalByHash = new Map<string, MobileFlaggedSignal>()
  for (const s of signals) {
    if (s.commitHash) {
      const existing = signalByHash.get(s.commitHash)
      if (!existing || (s.severity === 'error' && existing.severity !== 'error')) {
        signalByHash.set(s.commitHash, s)
      }
    }
  }

  const nodes: MobileTimelineNode[] = []
  let pendingLinear: GitCommit[] = []

  const flushFold = () => {
    if (pendingLinear.length === 0) return
    const first = pendingLinear[0]!
    const last = pendingLinear[pendingLinear.length - 1]!
    const paths: string[] = []
    const authorSet = new Set<string>()
    for (const c of pendingLinear) {
      if (c.author) authorSet.add(c.author)
      const ch = commitChangesByHash[c.hash]
      if (ch?.files) {
        for (const f of ch.files) paths.push(f.path)
      }
    }
    const { modules } = extractModulesAndFiles(paths)
    nodes.push({
      kind: 'fold',
      id: `fold-${first.short}-${last.short}`,
      commits: pendingLinear,
      count: pendingLinear.length,
      shortRange: pendingLinear.length === 1 ? first.short : `${last.short}..${first.short}`,
      authors: [...authorSet].slice(0, 3),
      modules,
    })
    pendingLinear = []
  }

  for (let i = 0; i < commits.length; i += 1) {
    const c = commits[i]!
    const isHead = Boolean(headHash ? c.hash === headHash : i === 0)
    const isMerge = c.parents.length > 1
    const isRevert = REVERT_RE.test(c.subject)
    const cleanRefs = c.refs.map((r) => r.replace(/^origin\//i, '').trim()).filter(Boolean)
    const hasRefs = cleanRefs.length > 0
    const matchedSignal = signalByHash.get(c.hash)

    const isMilestone = isHead || isMerge || isRevert || hasRefs || Boolean(matchedSignal)
    if (!isMilestone) {
      pendingLinear.push(c)
      continue
    }

    flushFold()

    const isPrimaryTip = cleanRefs.includes(primaryBranch)
    const mergeInfo = isMerge ? parseMergeInfo(c.subject, primaryBranch) : {}
    const sourceBranch = mergeInfo.source || matchedSignal?.sourceBranch
    const targetBranch = mergeInfo.target || matchedSignal?.targetBranch || (isMerge ? primaryBranch : undefined)

    let hazard: MobileTimelineHazard = null
    let hazardNote: string | undefined
    if (matchedSignal?.kind === 'env_pollution') {
      hazard = 'env_pollution'
      hazardNote = matchedSignal.sourceBranch ? `from:${matchedSignal.sourceBranch}` : 'env'
    } else if (matchedSignal?.kind === 'merge_collision' || matchedSignal?.kind === 'ci_gate_fail') {
      hazard = 'collision'
      hazardNote = matchedSignal.kind === 'ci_gate_fail' ? 'ci' : 'overlap'
    } else if (isRevert || matchedSignal?.kind === 'remerge_loss') {
      hazard = 'revert'
      hazardNote = 'revert'
    } else if (isMerge && sourceBranch && ENV_BRANCH_RE.test(sourceBranch) && targetBranch && !ENV_BRANCH_RE.test(targetBranch)) {
      hazard = 'env_pollution'
      hazardNote = `from:${sourceBranch}`
    }

    const sampledFiles = (commitChangesByHash[c.hash]?.files ?? []).map((f) => f.path)
    const signalFiles = matchedSignal?.involvedFiles ?? []
    const { modules, topFiles, fileCount } = extractModulesAndFiles([...sampledFiles, ...signalFiles])

    const nodeType: MobileTimelineMilestoneNode['nodeType'] = isRevert ? 'revert' : isMerge ? 'merge' : isPrimaryTip || isHead ? 'trunk' : 'ref'
    const ticketSource = [sourceBranch, targetBranch, ...cleanRefs, c.subject].filter(Boolean).join(' ')
    const ticketIds = extractTicketIds(ticketSource)
    const label =
      nodeType === 'merge' && sourceBranch ? sourceBranch : nodeType === 'revert' ? matchedSignal?.primaryFile || topFiles[0] || c.short : cleanRefs[0] || primaryBranch || c.short

    nodes.push({
      kind: 'milestone',
      id: `ms-${c.hash}`,
      hash: c.hash,
      shortHash: c.short,
      nodeType,
      refs: cleanRefs.slice(0, 3),
      ticketIds,
      sourceBranch,
      targetBranch,
      label,
      author: c.author,
      date: c.date,
      ageLabel: formatCompactAge(c.date, nowMs),
      hazard,
      hazardNote,
      hazardTitle: matchedSignal?.title,
      hazardReason: matchedSignal?.reason,
      modules,
      topFiles,
      fileCount,
      isHead,
      isPrimaryTip,
    })
  }

  flushFold()
  return nodes
}
