import type { GitCommit, GitCommitChanges } from '@/lib/git/types'
import { extractTicketIds } from '@/lib/mobile-app/timeline-tree'
import type { MobileBranchFlowItem, MobileBranchHealthState, MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { isLowInformationCommitSubject } from '@/lib/workdesk/capability-summary-refiner'
import {
  buildModuleBoundaryContext,
  classifyUniversalArtifactTag,
  detectManifestBoundaries,
  isGenericPackageShellKey,
  isPureRootMetaOrConfigFile,
  type ModuleArtifactTag,
  type ModuleBoundaryContext,
  resolvePerceivedModuleKey,
} from '@/lib/workdesk/module-boundary-resolver'

export {
  buildModuleBoundaryContext,
  classifyUniversalArtifactTag,
  detectManifestBoundaries,
  isGenericPackageShellKey,
  type ModuleArtifactTag,
  type ModuleBoundaryContext,
  resolvePerceivedModuleKey,
}

export interface PerceivedModuleBranchTouch {
  branchName: string
  isPrimary: boolean
  health: MobileBranchHealthState
  touchedFilesCount: number
  lastAuthor: string
  lastDate: string
  tipHash: string
  ticketOrIssueId?: string
}

export interface PerceivedModuleSampleFile {
  path: string
  commitHash: string
  onTrunk: boolean
  isOverlapping: boolean
}

export interface PerceivedRepoModule {
  /** Deterministic key `${repoKey}::${moduleKey}` */
  id: string
  repoKey: string
  repoName: string
  repoDescription?: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
  moduleKey: string
  totalFilesCount: number
  trunkFilesCount: number
  inFlightFilesCount: number
  percentage: number
  branches: PerceivedModuleBranchTouch[]
  overlappingFiles: string[]
  artifactTags: ModuleArtifactTag[]
  sampleFiles: PerceivedModuleSampleFile[]
  /** Cleaned recent commit subjects touching this module (for deterministic L0 change preview & L1 Agent summarization) */
  recentSubjects?: string[]
  /** Concise deterministic 1-line summary synthesized from recent commits when AI summarization is off */
  deterministicSummary?: string
  lastUpdatedAt: string
}

const ISSUE_HASH_RE = /(?:^|[^\w])#(\d{2,7})\b/
const GENERIC_BRANCH_NAMES = new Set([
  'main',
  'master',
  'develop',
  'dev',
  'auto_deve',
  'auto_test',
  'auto_test_backup',
  'test',
  'testing',
  'stg',
  'staging',
  'pre',
  'uat',
  'sit',
  'qa',
  'prod',
  'production',
  'release',
  'beta',
  'canary',
  'next',
  'head',
  'trunk',
])

const MERGE_BOILERPLATE_RE = /^merge\s+(?:pull\s+request\s+#\d+\s+from\s+|remote-tracking\s+branch\s+|branch\s+)/i
const MERGE_COLON_TITLE_RE = /^merge\s+(?:pull\s+request|branch)\b[^:\n]*:\s*(.+)$/i
const CONV_SCOPE_EXTRACT_RE = /^(?:feat|fix|refactor|perf|style|docs|test|chore|build|ci|revert)\(([^)]+)\)!?:\s*/i
const CONV_PREFIX_RE = /^(?:feat|fix|refactor|perf|style|docs|test|chore|build|ci|revert)(?:\([^)]+\))?!?:\s*/i

/**
 * Clean a raw Git commit subject into a concise, human-readable change phrase.
 * Extracts trailing PR/MR titles when present on merge subjects while filtering pure merge boilerplate.
 */
export function cleanCommitSubjectForSummary(rawSubject: string): string {
  const trimmed = rawSubject.trim().split('\n')[0]?.trim() || ''
  if (!trimmed) return ''
  let candidate = ''
  if (MERGE_BOILERPLATE_RE.test(trimmed)) {
    const trailing = MERGE_COLON_TITLE_RE.exec(trimmed)?.[1]?.trim() || ''
    if (!trailing) return ''
    candidate = trailing
      .replace(CONV_PREFIX_RE, '')
      .replace(/\s*\[?AI-(?:NONE|COPILOT|CURSOR|CLAUDE|ASSISTED)\]?\b/gi, '')
      .replace(/\s*\(#\d+\)\s*$/, '')
      .trim()
  } else {
    candidate = trimmed
      .replace(CONV_PREFIX_RE, '')
      .replace(/\s*\[?AI-(?:NONE|COPILOT|CURSOR|CLAUDE|ASSISTED)\]?\b/gi, '')
      .replace(/\s*\(#\d+\)\s*$/, '')
      .trim()
  }
  return isLowInformationCommitSubject(candidate) ? '' : candidate
}

export function extractUniversalCorrelationToken(branchOrSubject: string): string | undefined {
  const ticket = extractTicketIds(branchOrSubject)[0]
  if (ticket) return ticket
  const issueMatch = ISSUE_HASH_RE.exec(branchOrSubject)
  if (issueMatch?.[1]) return `#${issueMatch[1]}`
  return undefined
}

export function normalizeSharedFeatureBranchKey(branchName: string): string | undefined {
  const clean = branchName.trim().replace(/^origin\//i, '')
  if (!clean || GENERIC_BRANCH_NAMES.has(clean.toLowerCase())) return undefined
  return clean.toLowerCase()
}

export interface ExtractRepoPerceivedModulesParams {
  repoKey: string
  repoName: string
  repoDescription?: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
  primaryBranch: string
  commits: readonly GitCommit[]
  commitChangesByHash: Record<string, GitCommitChanges>
  branchFlows: readonly MobileBranchFlowItem[]
  signals: readonly MobileFlaggedSignal[]
}

/**
 * Compute full 4-dimensional L0 perceived modules for a single repository.
 */
export function extractRepoPerceivedModules(params: ExtractRepoPerceivedModulesParams): PerceivedRepoModule[] {
  const { repoKey, repoName, repoDescription, remoteUrl, provider, primaryBranch, commits, commitChangesByHash, branchFlows, signals } = params
  const canonicalRepoKey =
    (remoteUrl || repoKey)
      .trim()
      .replace(/\.git$/i, '')
      .toLowerCase() || repoKey

  const allPaths: string[] = []
  for (const ch of Object.values(commitChangesByHash)) {
    for (const f of ch.files || []) {
      if (f.path) allPaths.push(f.path)
    }
  }
  for (const sig of signals) {
    for (const p of sig.involvedFiles || []) {
      if (p) allPaths.push(p)
    }
  }
  if (allPaths.length === 0) return []

  const ctx = buildModuleBoundaryContext(allPaths)
  const commitByHash = new Map<string, GitCommit>()
  for (const c of commits) commitByHash.set(c.hash, c)

  // Map tip commits and active branch attribution
  const flowByTipHash = new Map<string, MobileBranchFlowItem[]>()
  const flowByName = new Map<string, MobileBranchFlowItem>()
  for (const flow of branchFlows) {
    flowByName.set(flow.name, flow)
    if (flow.tipHash) {
      const list = flowByTipHash.get(flow.tipHash) || []
      list.push(flow)
      flowByTipHash.set(flow.tipHash, list)
    }
  }

  const overlappingFileSet = new Set<string>()
  for (const sig of signals) {
    if (sig.kind === 'merge_collision') {
      for (const p of sig.involvedFiles || []) overlappingFileSet.add(p)
    }
  }
  for (const flow of branchFlows) {
    for (const p of flow.overlappingFiles || []) overlappingFileSet.add(p)
  }

  interface Accumulator {
    allFiles: Set<string>
    trunkFiles: Set<string>
    inFlightFiles: Set<string>
    overlappingFiles: Set<string>
    artifactTags: Set<ModuleArtifactTag>
    branches: Map<string, PerceivedModuleBranchTouch>
    sampleFiles: Map<string, PerceivedModuleSampleFile>
    recentSubjects: string[]
    seenSubjects: Set<string>
    lastUpdatedAt: string
    touchCount: number
  }

  const buckets = new Map<string, Accumulator>()
  let totalFileTouches = 0

  const ensureBucket = (moduleKey: string): Accumulator => {
    let acc = buckets.get(moduleKey)
    if (!acc) {
      acc = {
        allFiles: new Set(),
        trunkFiles: new Set(),
        inFlightFiles: new Set(),
        overlappingFiles: new Set(),
        artifactTags: new Set(),
        branches: new Map(),
        sampleFiles: new Map(),
        recentSubjects: [],
        seenSubjects: new Set(),
        lastUpdatedAt: '',
        touchCount: 0,
      }
      buckets.set(moduleKey, acc)
    }
    return acc
  }

  const recordBranchTouch = (acc: Accumulator, flow: MobileBranchFlowItem, fileCountDelta: number, commitDate?: string) => {
    const prev = acc.branches.get(flow.name)
    if (prev) {
      prev.touchedFilesCount += fileCountDelta
      return
    }
    acc.branches.set(flow.name, {
      branchName: flow.name,
      isPrimary: flow.isPrimary,
      health: flow.health,
      touchedFilesCount: Math.max(1, fileCountDelta),
      lastAuthor: flow.lastAuthor,
      lastDate: flow.lastDate || commitDate || '',
      tipHash: flow.tipHash,
      ticketOrIssueId: extractUniversalCorrelationToken(flow.name),
    })
  }

  for (const [hash, changes] of Object.entries(commitChangesByHash)) {
    const commit = commitByHash.get(hash)
    const refNames = (commit?.refs || [])
      .map((r) =>
        r
          .replace(/^HEAD\s*->\s*/i, '')
          .replace(/^origin\//i, '')
          .trim()
      )
      .filter(Boolean)
    const matchedFlows = flowByTipHash.get(hash) || refNames.map((n) => flowByName.get(n)).filter((f): f is MobileBranchFlowItem => Boolean(f))
    const hasNonPrimaryBranchRef = matchedFlows.some((f) => !f.isPrimary)
    const onTrunk = !hasNonPrimaryBranchRef || matchedFlows.some((f) => f.isPrimary) || refNames.includes(primaryBranch)

    const perModuleCount = new Map<string, number>()

    for (const f of changes.files || []) {
      if (!f.path) continue
      const modKey = resolvePerceivedModuleKey(f.path, ctx)
      const acc = ensureBucket(modKey)
      acc.allFiles.add(f.path)
      acc.touchCount += 1
      totalFileTouches += 1

      if (onTrunk) acc.trunkFiles.add(f.path)
      if (hasNonPrimaryBranchRef) acc.inFlightFiles.add(f.path)

      const isOverlapping = overlappingFileSet.has(f.path)
      if (isOverlapping) acc.overlappingFiles.add(f.path)

      const tag = classifyUniversalArtifactTag(f.path)
      if (tag) acc.artifactTags.add(tag)

      if (commit?.date && (!acc.lastUpdatedAt || Date.parse(commit.date) > Date.parse(acc.lastUpdatedAt))) {
        acc.lastUpdatedAt = commit.date
      }

      if (!acc.sampleFiles.has(f.path) && (acc.sampleFiles.size < 6 || isOverlapping)) {
        acc.sampleFiles.set(f.path, {
          path: f.path,
          commitHash: hash,
          onTrunk,
          isOverlapping,
        })
      }

      perModuleCount.set(modKey, (perModuleCount.get(modKey) ?? 0) + 1)
    }

    const commitSubjectsForEntry: string[] = []
    if (commit?.subject) {
      const direct = cleanCommitSubjectForSummary(commit.subject)
      if (direct) commitSubjectsForEntry.push(direct)
    }
    // When a sampled entry is a Merge Commit, walk its 2nd-parent feature branch lineage in `commits` to harvest real feature commit messages!
    if (commit && commit.parents.length > 1 && commit.parents[1]) {
      const firstParent = commit.parents[0]
      let cursorHash: string | undefined = commit.parents[1]
      let hops = 0
      while (cursorHash && cursorHash !== firstParent && hops < 4) {
        const mergedCommit = commitByHash.get(cursorHash)
        if (!mergedCommit) break
        const msg = cleanCommitSubjectForSummary(mergedCommit.subject)
        if (msg) commitSubjectsForEntry.push(msg)
        cursorHash = mergedCommit.parents[0]
        hops += 1
      }
    }

    for (const [modKey, count] of perModuleCount.entries()) {
      const acc = ensureBucket(modKey)
      for (const msg of commitSubjectsForEntry) {
        if (acc.recentSubjects.length >= 5) break
        const low = msg.toLowerCase()
        if (!acc.seenSubjects.has(low)) {
          acc.seenSubjects.add(low)
          acc.recentSubjects.push(msg)
        }
      }
      if (matchedFlows.length > 0) {
        for (const flow of matchedFlows) {
          recordBranchTouch(acc, flow, count, commit?.date)
        }
      } else {
        const primaryFlow = flowByName.get(primaryBranch)
        if (primaryFlow) {
          recordBranchTouch(acc, primaryFlow, count, commit?.date)
        }
      }
    }
  }

  // Also attribute collision signals directly to branches & modules even when branch tip diffs weren't sampled
  for (const sig of signals) {
    for (const filePath of sig.involvedFiles || []) {
      if (!filePath) continue
      const modKey = resolvePerceivedModuleKey(filePath, ctx)
      const acc = ensureBucket(modKey)
      acc.allFiles.add(filePath)
      if (sig.kind === 'merge_collision') {
        acc.overlappingFiles.add(filePath)
        acc.inFlightFiles.add(filePath)
      }
      for (const rawBName of [sig.sourceBranch, sig.targetBranch]) {
        const bName = rawBName?.trim()
        if (!bName || /^[0-9a-f]{6,40}$/i.test(bName) || bName.toUpperCase() === 'HEAD') continue
        const cleanBName = bName.replace(/^origin\//i, '')
        const flow = flowByName.get(bName) || flowByName.get(cleanBName) || flowByName.get(`origin/${cleanBName}`)
        if (flow) {
          recordBranchTouch(acc, flow, 1, sig.date)
        } else {
          const prev = acc.branches.get(cleanBName)
          if (prev) {
            prev.touchedFilesCount += 1
          } else {
            acc.branches.set(cleanBName, {
              branchName: cleanBName,
              isPrimary: cleanBName === primaryBranch,
              health: sig.kind === 'merge_collision' ? 'collision' : 'diverged',
              touchedFilesCount: 1,
              lastAuthor: sig.author || '',
              lastDate: sig.date || '',
              tipHash: sig.commitHash || '',
              ticketOrIssueId: extractUniversalCorrelationToken(cleanBName),
            })
          }
        }
      }
      if (sig.commitHash && !acc.sampleFiles.has(filePath) && acc.sampleFiles.size < 6) {
        acc.sampleFiles.set(filePath, {
          path: filePath,
          commitHash: sig.commitHash,
          onTrunk: false,
          isOverlapping: sig.kind === 'merge_collision',
        })
      }
    }
  }

  // Eliminate `root` / generic shell cards: fold root config files when domain modules exist, or unify single-package SDK/plugin repos under `repoName`
  const nonShellKeys = [...buckets.keys()].filter((k) => !isGenericPackageShellKey(k))
  if (nonShellKeys.length > 0 && buckets.has('root')) {
    const rootAcc = buckets.get('root')!
    if ([...rootAcc.allFiles].every(isPureRootMetaOrConfigFile) && rootAcc.overlappingFiles.size === 0) {
      const primaryAcc = buckets.get(nonShellKeys[0]!)!
      for (const tag of rootAcc.artifactTags) primaryAcc.artifactTags.add(tag)
      buckets.delete('root')
    }
  } else if (nonShellKeys.length === 0 && buckets.size > 0 && !buckets.has('app-shell')) {
    const packageKey = repoName.trim() || 'package'
    if (!(buckets.size === 1 && buckets.has(packageKey))) {
      const merged = [...buckets.values()].reduce<Accumulator>(
        (dst, src) => {
          src.allFiles.forEach((f) => dst.allFiles.add(f))
          src.trunkFiles.forEach((f) => dst.trunkFiles.add(f))
          src.inFlightFiles.forEach((f) => dst.inFlightFiles.add(f))
          src.overlappingFiles.forEach((f) => dst.overlappingFiles.add(f))
          src.artifactTags.forEach((t) => dst.artifactTags.add(t))
          src.branches.forEach((bVal, bKey) => {
            const prev = dst.branches.get(bKey)
            if (prev) prev.touchedFilesCount += bVal.touchedFilesCount
            else dst.branches.set(bKey, { ...bVal })
          })
          src.sampleFiles.forEach((sf, fKey) => {
            if (!dst.sampleFiles.has(fKey) && (dst.sampleFiles.size < 6 || sf.isOverlapping)) dst.sampleFiles.set(fKey, sf)
          })
          src.recentSubjects.forEach((subj) => {
            const low = subj.toLowerCase()
            if (!dst.seenSubjects.has(low) && dst.recentSubjects.length < 5) {
              dst.seenSubjects.add(low)
              dst.recentSubjects.push(subj)
            }
          })
          if (src.lastUpdatedAt && (!dst.lastUpdatedAt || Date.parse(src.lastUpdatedAt) > Date.parse(dst.lastUpdatedAt))) dst.lastUpdatedAt = src.lastUpdatedAt
          dst.touchCount += src.touchCount
          return dst
        },
        {
          allFiles: new Set(),
          trunkFiles: new Set(),
          inFlightFiles: new Set(),
          overlappingFiles: new Set(),
          artifactTags: new Set(),
          branches: new Map(),
          sampleFiles: new Map(),
          recentSubjects: [],
          seenSubjects: new Set(),
          lastUpdatedAt: '',
          touchCount: 0,
        }
      )
      buckets.clear()
      buckets.set(packageKey, merged)
    }
  }

  // Enrich buckets with all in-memory Git log commit messages (conventional commit scopes & repo-level recent messages)
  const bucketByTailKey = new Map<string, Accumulator>()
  for (const [k, acc] of buckets.entries()) {
    bucketByTailKey.set(k.toLowerCase(), acc)
    const tail = k.split('/').pop()?.toLowerCase()
    if (tail && !bucketByTailKey.has(tail)) bucketByTailKey.set(tail, acc)
  }

  const repoRecentSubjects: string[] = []
  const repoSeenSubjects = new Set<string>()
  for (const c of commits.slice(0, 45)) {
    const cleaned = cleanCommitSubjectForSummary(c.subject || '')
    if (!cleaned) continue
    const low = cleaned.toLowerCase()
    if (!repoSeenSubjects.has(low) && repoRecentSubjects.length < 5) {
      repoSeenSubjects.add(low)
      repoRecentSubjects.push(cleaned)
    }

    const scopeRaw = CONV_SCOPE_EXTRACT_RE.exec(c.subject || '')?.[1]
      ?.trim()
      .toLowerCase()
    if (scopeRaw) {
      const matchedBucket = bucketByTailKey.get(scopeRaw)
      if (matchedBucket && matchedBucket.recentSubjects.length < 5 && !matchedBucket.seenSubjects.has(low)) {
        matchedBucket.seenSubjects.add(low)
        matchedBucket.recentSubjects.push(cleaned)
      }
    }
  }

  const sortedBuckets = [...buckets.entries()]
    .sort((a, b) => {
      // Deprioritize `root` / `app-shell` behind concrete feature modules unless they are the only ones
      const aShell = a[0] === 'root' || a[0] === 'app-shell' ? 1 : 0
      const bShell = b[0] === 'root' || b[0] === 'app-shell' ? 1 : 0
      if (aShell !== bShell) return aShell - bShell
      if (b[1].allFiles.size !== a[1].allFiles.size) return b[1].allFiles.size - a[1].allFiles.size
      return b[1].touchCount - a[1].touchCount
    })
    .slice(0, 10)

  // Backfill primary/dominant modules with repo-level commit messages when merge-only sampling had no direct module messages
  if (repoRecentSubjects.length > 0 && sortedBuckets.length > 0) {
    for (let i = 0; i < sortedBuckets.length; i += 1) {
      const [, acc] = sortedBuckets[i]!
      const share = totalFileTouches > 0 ? acc.touchCount / totalFileTouches : 0
      if ((i === 0 || share >= 0.4 || sortedBuckets.length === 1) && acc.recentSubjects.length === 0) {
        for (const msg of repoRecentSubjects.slice(0, 3)) {
          const low = msg.toLowerCase()
          if (!acc.seenSubjects.has(low)) {
            acc.seenSubjects.add(low)
            acc.recentSubjects.push(msg)
          }
        }
      }
    }
  }

  // Count how many distinct visible modules share each commit subject so a single repo-wide sweep isn't parroted on 8 tiles
  const subjectBucketFreq = new Map<string, number>()
  for (const [, acc] of sortedBuckets) {
    for (const s of acc.recentSubjects) {
      const low = s.toLowerCase()
      subjectBucketFreq.set(low, (subjectBucketFreq.get(low) ?? 0) + 1)
    }
  }
  const claimedBroadSubjects = new Set<string>()

  return sortedBuckets.map(([moduleKey, acc]) => {
    const sampleList = [...acc.sampleFiles.values()].sort((a, b) => Number(b.isOverlapping) - Number(a.isOverlapping)).slice(0, 5)
    const branches = [...acc.branches.values()].sort((a, b) => Number(a.isPrimary) - Number(b.isPrimary) || b.touchedFilesCount - a.touchedFilesCount)
    const recentSubjects = acc.recentSubjects.slice(0, 5)
    const distinctiveSubjects = recentSubjects.filter((s) => {
      const low = s.toLowerCase()
      const freq = subjectBucketFreq.get(low) ?? 1
      if (freq < 3) return true
      if (!claimedBroadSubjects.has(low)) {
        claimedBroadSubjects.add(low)
        return true
      }
      return false
    })
    const keyFileFallback = sampleList
      .slice(0, 3)
      .map(
        (sf) =>
          sf.path
            .split('/')
            .pop()
            ?.replace(/\.[a-z0-9]+$/i, '') || sf.path
      )
      .filter((name, idx, arr) => Boolean(name) && arr.indexOf(name) === idx)
      .join(' · ')
    const deterministicSummary = distinctiveSubjects.length > 0 ? distinctiveSubjects.slice(0, 2).join(' · ') : keyFileFallback
    return {
      id: `${canonicalRepoKey}::${moduleKey}`,
      repoKey: canonicalRepoKey,
      repoName,
      ...(repoDescription ? { repoDescription } : {}),
      remoteUrl,
      provider,
      moduleKey,
      totalFilesCount: acc.allFiles.size,
      trunkFilesCount: acc.trunkFiles.size,
      inFlightFilesCount: acc.inFlightFiles.size,
      percentage: totalFileTouches > 0 ? Math.max(4, Math.round((acc.touchCount / totalFileTouches) * 100)) : 0,
      branches,
      overlappingFiles: [...acc.overlappingFiles],
      artifactTags: [...acc.artifactTags],
      sampleFiles: sampleList,
      recentSubjects,
      deterministicSummary,
      lastUpdatedAt: acc.lastUpdatedAt,
    }
  })
}
