import { isLineMarked, parseLineMarks } from '@/lib/git/line-marks'
import type { GitCommit, GitCommitChanges, GitLogView } from '@/lib/git/types'
import type { TeamBranchActivityItem } from '@/lib/team/types'
import { extractRepoPerceivedModules } from '@/lib/workdesk/module-perception'

import { cleanRefName, detectParallelBranchCollisions, normalizeLogicalBranchName } from './pulse-collision-detector'
import type {
  MobileBranchFlowItem,
  MobileBranchHealthState,
  MobileEvidenceLine,
  MobileEvidenceSlice,
  MobileFeatureBatch,
  MobileFlaggedSignal,
  MobileModuleHotspot,
  MobileRepoPulseSnapshot,
} from './types'

const DAY_MS = 86_400_000
const ENV_BRANCH_PATTERN = /^(?:origin\/)?(?:stg|staging|test|testing|qa|uat|sandbox|sit)(?:[/_-].*)?$/i
const PRIMARY_BRANCH_NAMES = new Set(['main', 'master', 'trunk'])

function resolvePrimaryBranch(view: GitLogView): string {
  const branches = view.branches || []
  if (view.branch && PRIMARY_BRANCH_NAMES.has(view.branch.toLowerCase())) return view.branch
  const found = branches.find((b) => PRIMARY_BRANCH_NAMES.has(b.name.toLowerCase()))
  const remoteFound = (view.remotes || []).find((r) => r.branch && PRIMARY_BRANCH_NAMES.has(r.branch.toLowerCase()))
  return found?.name || remoteFound?.branch || view.branch || branches[0]?.name || 'master'
}

function parseMergeSubjectBranches(subject: string, fallbackTarget: string): { source?: string; target: string } | null {
  const s = subject.trim()
  const glMerge = /^Merge branch ['"]?([^'"]+)['"]?(?:\s+into\s+['"]?([^'"]+)['"]?)?/i.exec(s)
  if (glMerge?.[1]) {
    return { source: glMerge[1].trim(), target: (glMerge[2] || fallbackTarget).trim() }
  }
  const ghPr = /^Merge pull request #\d+ from [^/\s]+\/([^\s]+)/i.exec(s)
  if (ghPr?.[1]) {
    return { source: ghPr[1].trim(), target: fallbackTarget }
  }
  return null
}

function extractTopModuleName(filePath: string): string {
  const parts = filePath.replace(/^\/+/, '').split('/').filter(Boolean)
  if (parts.length <= 1) return 'root'
  if ((parts[0] === 'src' || parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'services' || parts[0] === 'lib' || parts[0] === 'components') && parts[1]) {
    return `${parts[0]}/${parts[1]}`
  }
  return parts[0]!
}

export interface AnalyzeRepoMobilePulseInput {
  view: GitLogView
  commitChangesByHash?: Record<string, GitCommitChanges>
  teamBranchActivities?: TeamBranchActivityItem[]
  verifiedSignatures?: ReadonlySet<string>
  tr?: (key: string, params?: Record<string, string | number>) => string
  nowMs?: number
}

function formatMsg(tr: AnalyzeRepoMobilePulseInput['tr'], key: string, fallback: string, params?: Record<string, string | number>): string {
  const raw = tr?.(key, params) || fallback
  if (!params) return raw
  let out = raw
  for (const [k, v] of Object.entries(params)) {
    out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
  }
  return out
}

/**
 * Pure TypeScript deterministic branch sanity, anomaly radar, and macro evolution analyzer.
 * Zero Node/DOM dependencies so it executes identically in Web, Edge, Mobile Apps, and unit tests.
 */
export function analyzeRepoMobilePulse({
  view,
  commitChangesByHash = {},
  teamBranchActivities = [],
  verifiedSignatures = new Set(),
  tr,
  nowMs = Date.now(),
}: AnalyzeRepoMobilePulseInput): MobileRepoPulseSnapshot {
  const primaryBranch = resolvePrimaryBranch(view)
  const commits = view.commits || []
  const commitByHash = new Map<string, GitCommit>()
  const commitIndexByHash = new Map<string, number>()
  commits.forEach((c, idx) => {
    commitByHash.set(c.hash, c)
    commitIndexByHash.set(c.hash, idx)
  })

  const signals: MobileFlaggedSignal[] = []
  const pollutedBranches = new Map<string, { envBranch: string; commit: GitCommit }>()

  // 1. Detect environment branch pollution (`stg` / `test` / `qa` merged into feature or trunk)
  for (const commit of commits.slice(0, 80)) {
    const mergeInfo = parseMergeSubjectBranches(commit.subject, primaryBranch)
    if (mergeInfo?.source && ENV_BRANCH_PATTERN.test(mergeInfo.source) && !ENV_BRANCH_PATTERN.test(mergeInfo.target)) {
      const files = commitChangesByHash[commit.hash]?.files.map((f) => f.path) || []
      const sig = `pollution:${commit.hash}:${mergeInfo.source}->${mergeInfo.target}`
      pollutedBranches.set(mergeInfo.target, { envBranch: mergeInfo.source, commit })
      signals.push({
        id: sig,
        signature: sig,
        kind: 'env_pollution',
        severity: 'error',
        source: 'program',
        title: formatMsg(tr, 'gitAgent.mobileSignalPollutionTitle', '{source} environment branch merged into {target}', {
          source: mergeInfo.source,
          target: mergeInfo.target,
        }),
        reason: formatMsg(
          tr,
          'gitAgent.mobileSignalPollutionReason',
          'Commit {short} merged integration branch "{source}" into "{target}", risking unverified environment code pollution.',
          { short: commit.short, source: mergeInfo.source, target: mergeInfo.target }
        ),
        sourceBranch: mergeInfo.source,
        targetBranch: mergeInfo.target,
        commitHash: commit.hash,
        shortHash: commit.short,
        author: commit.author,
        date: commit.date,
        primaryFile: files[0],
        involvedFiles: files,
        verified: verifiedSignatures.has(sig),
      })
    }
  }

  // 2. Detect revert + active re-merge silent loss hazards
  for (const commit of commits.slice(0, 60)) {
    const revertMatch = /^Revert ['"](.+)['"]$/i.exec(commit.subject.trim())
    if (revertMatch?.[1]) {
      const revertedTitle = revertMatch[1].trim()
      const relatedActiveBranch = view.branches.find((b) => !PRIMARY_BRANCH_NAMES.has(b.name.toLowerCase()) && revertedTitle.toLowerCase().includes(b.name.toLowerCase()))
      const files = commitChangesByHash[commit.hash]?.files.map((f) => f.path) || []
      const sig = `remerge:${commit.hash}`
      signals.push({
        id: sig,
        signature: sig,
        kind: 'remerge_loss',
        severity: 'warn',
        source: 'program',
        title: relatedActiveBranch
          ? formatMsg(tr, 'gitAgent.mobileSignalRemergeTitle', 'Post-revert re-merge hazard ({branch})', { branch: relatedActiveBranch.name })
          : formatMsg(tr, 'gitAgent.mobileSignalRemergeFallbackTitle', 'Recent revert commit ({short})', { short: commit.short }),
        reason: formatMsg(
          tr,
          'gitAgent.mobileSignalRemergeReason',
          'Trunk reverted "{title}"; re-merging the original branch without cherry-pick rebuild silently drops earlier changes.',
          { title: revertedTitle.slice(0, 48) }
        ),
        sourceBranch: relatedActiveBranch?.name,
        targetBranch: primaryBranch,
        commitHash: commit.hash,
        shortHash: commit.short,
        author: commit.author,
        date: commit.date,
        primaryFile: files[0],
        involvedFiles: files,
        verified: verifiedSignatures.has(sig),
      })
    }
  }

  // 3. Fuse Team Conflict Radar parallel branch activities + genuinely independent unmerged branch file overlaps
  const knownRemotes = new Set<string>(['origin', 'upstream', ...(view.remotes || []).map((r) => r.remote).filter(Boolean)])
  const collisionResult = detectParallelBranchCollisions({
    view,
    primaryBranch,
    commits,
    commitByHash,
    commitChangesByHash,
    teamBranchActivities,
    verifiedSignatures,
    formatMessage: (key, fallback, params) => formatMsg(tr, key, fallback, params),
  })
  signals.push(...collisionResult.signals)
  const { collisionFilesByBranch } = collisionResult

  // 4. Evaluate active branch flows & sanity (combine local branches + unique remote tracking branches)
  const branchFlows: MobileBranchFlowItem[] = []
  const seenBranchNames = new Set<string>()
  const candidateBranches: Array<{ name: string; tip: string; fallbackAuthor?: string; fallbackDate?: string }> = []
  for (const br of view.branches || []) {
    if (!br?.name || seenBranchNames.has(br.name)) continue
    seenBranchNames.add(br.name)
    candidateBranches.push({ name: br.name, tip: br.tip || '' })
  }
  for (const rem of view.remotes || []) {
    const cleanName = rem?.branch?.trim()
    if (!cleanName || cleanName === 'HEAD' || seenBranchNames.has(cleanName)) continue
    seenBranchNames.add(cleanName)
    candidateBranches.push({ name: cleanName, tip: rem.tip || '', fallbackAuthor: rem.author, fallbackDate: rem.date })
  }

  for (const br of candidateBranches.slice(0, 48)) {
    const isPrimary = br.name === primaryBranch || PRIMARY_BRANCH_NAMES.has(br.name.toLowerCase())
    const tipCommit = commitByHash.get(br.tip) || commits.find((c) => (c.refs || []).some((r) => cleanRefName(r) === br.name))
    const tipIdx = tipCommit ? (commitIndexByHash.get(tipCommit.hash) ?? 0) : 0
    const rawDate = tipCommit?.date || br.fallbackDate
    const parsedDate = rawDate ? Date.parse(rawDate) : nowMs
    const ageDays = Number.isFinite(parsedDate) ? Math.max(0, Math.floor((nowMs - parsedDate) / DAY_MS)) : 0
    const behindEstimate = isPrimary ? 0 : tipIdx
    const pollution = pollutedBranches.get(br.name)
    const logicalBrName = normalizeLogicalBranchName(br.name, knownRemotes) || br.name
    const collisions = collisionFilesByBranch.get(logicalBrName) || collisionFilesByBranch.get(br.name) || []
    const isEnvBranch = ENV_BRANCH_PATTERN.test(br.name)

    let health: MobileBranchHealthState = 'healthy'
    if (pollution) health = 'polluted'
    else if (collisions.length > 0) health = 'collision'
    else if (!isPrimary && !isEnvBranch && (behindEstimate >= 25 || ageDays >= 21)) health = 'diverged'

    if (health === 'diverged' && !isPrimary) {
      const sig = `diverged:${br.name}:${(br.tip || '').slice(0, 8)}`
      signals.push({
        id: sig,
        signature: sig,
        kind: 'branch_sanity',
        severity: 'warn',
        source: 'program',
        title: formatMsg(tr, 'gitAgent.mobileSignalDivergedTitle', 'Branch diverged from trunk: {branch}', { branch: br.name }),
        reason:
          behindEstimate >= 25
            ? formatMsg(
                tr,
                'gitAgent.mobileSignalDivergedBehindReason',
                'Lagging {behind}+ commits behind {primary} without sync; stacking more edits risks heavy merge conflicts.',
                { behind: behindEstimate, primary: primaryBranch }
              )
            : formatMsg(tr, 'gitAgent.mobileSignalDivergedAgeReason', 'Inactive for {days} days without merging into {primary}; confirm whether to sync or archive.', {
                days: ageDays,
                primary: primaryBranch,
              }),
        sourceBranch: br.name,
        targetBranch: primaryBranch,
        commitHash: tipCommit?.hash || br.tip,
        shortHash: (tipCommit?.hash || br.tip || '').slice(0, 7),
        author: tipCommit?.author || br.fallbackAuthor,
        date: rawDate,
        involvedFiles: [],
        verified: verifiedSignatures.has(sig),
      })
    }

    branchFlows.push({
      name: br.name,
      baseBranch: primaryBranch,
      targetBranch: isPrimary ? primaryBranch : primaryBranch,
      isPrimary,
      health,
      tipHash: tipCommit?.hash || br.tip,
      shortHash: (tipCommit?.hash || br.tip || '').slice(0, 7),
      lastSubject: tipCommit?.subject || br.name,
      lastAuthor: tipCommit?.author || br.fallbackAuthor || '',
      lastDate: rawDate || '',
      ageDays,
      uniqueCommitsSampled: isPrimary ? 0 : Math.max(1, Math.min(12, tipIdx === 0 ? 1 : 3)),
      behindEstimate,
      pollutedFrom: pollution?.envBranch,
      overlappingFiles: collisions.length > 0 ? collisions : undefined,
    })
  }

  branchFlows.sort((a, b) => {
    const rank = (s: MobileBranchHealthState) => (s === 'polluted' ? 0 : s === 'collision' ? 1 : s === 'diverged' ? 2 : 3)
    if (rank(a.health) !== rank(b.health)) return rank(a.health) - rank(b.health)
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1
    return a.ageDays - b.ageDays
  })

  // 5. Compute Universal 4D Perceived Modules, Macro Module Hotspots & Feature Merge Batches
  const repoKey = view.remoteKey || view.displayPath || view.repo
  const repoName =
    repoKey
      .split('/')
      .filter(Boolean)
      .pop()
      ?.replace(/\.git$/i, '') || repoKey
  const remoteUrl = view.remoteUrl || view.repo

  const perceivedModules = extractRepoPerceivedModules({
    repoKey,
    repoName,
    repoDescription: view.repoDescription,
    remoteUrl,
    provider: remoteUrl.toLowerCase().includes('github') ? 'github' : 'gitlab',
    primaryBranch,
    commits,
    commitChangesByHash,
    branchFlows,
    signals,
  })

  const moduleHotspots: MobileModuleHotspot[] =
    perceivedModules.length > 0
      ? perceivedModules.slice(0, 6).map((pm) => ({
          moduleName: pm.moduleKey,
          touchCount: pm.totalFilesCount,
          percentage: pm.percentage,
          sampleFiles: pm.sampleFiles.map((sf) => sf.path),
        }))
      : (() => {
          const moduleCounts = new Map<string, { count: number; files: Set<string> }>()
          let totalFileTouches = 0
          for (const changes of Object.values(commitChangesByHash)) {
            for (const f of changes.files || []) {
              const mod = extractTopModuleName(f.path)
              const entry = moduleCounts.get(mod) || { count: 0, files: new Set<string>() }
              entry.count += 1
              if (entry.files.size < 4) entry.files.add(f.path)
              moduleCounts.set(mod, entry)
              totalFileTouches += 1
            }
          }
          return [...moduleCounts.entries()]
            .sort((a, b) => b[1].count - a[1].count)
            .slice(0, 5)
            .map(([moduleName, info]) => ({
              moduleName,
              touchCount: info.count,
              percentage: totalFileTouches > 0 ? Math.max(4, Math.round((info.count / totalFileTouches) * 100)) : 0,
              sampleFiles: [...info.files],
            }))
        })()

  const featureBatches: MobileFeatureBatch[] = []
  let idx = 0
  while (idx < Math.min(commits.length, 40) && featureBatches.length < 10) {
    const c = commits[idx]!
    const isMerge = c.parents.length > 1
    const mergeInfo = parseMergeSubjectBranches(c.subject, primaryBranch)
    const touchedFiles = commitChangesByHash[c.hash]?.files.map((f) => f.path) || []

    if (isMerge || mergeInfo) {
      featureBatches.push({
        id: c.hash,
        title: c.subject,
        sourceBranch: mergeInfo?.source,
        targetBranch: mergeInfo?.target || primaryBranch,
        headHash: c.hash,
        shortHash: c.short,
        author: c.author,
        date: c.date,
        commitCount: Math.max(2, c.parents.length),
        mrRef: c.mrRef,
        touchedFiles,
        isMerge: true,
      })
      idx += 1
      continue
    }

    // Group consecutive non-merge commits by the same author into a single feature wave
    let groupedCount = 1
    while (idx + groupedCount < Math.min(commits.length, 40) && commits[idx + groupedCount]?.author === c.author && commits[idx + groupedCount]!.parents.length <= 1) {
      groupedCount += 1
      if (groupedCount >= 5) break
    }
    featureBatches.push({
      id: c.hash,
      title: c.subject,
      targetBranch: primaryBranch,
      headHash: c.hash,
      shortHash: c.short,
      author: c.author,
      date: c.date,
      commitCount: groupedCount,
      mrRef: c.mrRef,
      touchedFiles,
      isMerge: false,
    })
    idx += groupedCount
  }

  // Sort unverified errors first, then unverified warnings, then verified items
  signals.sort((a, b) => {
    if (Boolean(a.verified) !== Boolean(b.verified)) return a.verified ? 1 : -1
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
    return 0
  })

  const recentCutoff = nowMs - 7 * DAY_MS
  const recentCommits = commits.filter((c) => {
    const t = Date.parse(c.date)
    return !Number.isFinite(t) || t >= recentCutoff
  })
  const recentMerges = recentCommits.filter((c) => c.parents.length > 1)

  return {
    repoUrl: remoteUrl,
    repoKey,
    repoName,
    ...(view.repoDescription ? { repoDescription: view.repoDescription } : {}),
    primaryBranch,
    signals,
    activeSignalsCount: signals.filter((s) => !s.verified).length,
    branchFlows,
    moduleHotspots,
    perceivedModules,
    featureBatches,
    recentWindowCommits: recentCommits.length,
    recentWindowMerges: recentMerges.length,
    topModuleName: moduleHotspots[0]?.moduleName,
    topModulePct: moduleHotspots[0]?.percentage,
  }
}

/**
 * Extract focused `±contextRadius` code evidence slices around marked lines (`?lines=L15,R28-34`)
 * or around changed diff hunks so mobile verification never dumps thousands of irrelevant lines upfront.
 */
export function extractFocusedEvidenceSlices(params: {
  patch?: string
  content?: string
  markedLines?: string
  contextRadius?: number
  expandAll?: boolean
}): MobileEvidenceSlice[] {
  const { patch = '', content = '', markedLines = '', contextRadius = 10, expandAll = false } = params
  const parsedMarks = parseLineMarks(markedLines)
  const hasMarks = parsedMarks.length > 0

  if (patch.trim()) {
    const rawLines = patch.replace(/\r?\n$/, '').split('\n')
    const slices: MobileEvidenceSlice[] = []
    let currentHeader = ''
    let oldLn = 0
    let newLn = 0
    let hunkLines: MobileEvidenceLine[] = []

    const flushHunk = (idx: number) => {
      if (hunkLines.length === 0) return
      if (expandAll || !hasMarks) {
        const cap = expandAll ? hunkLines.length : Math.min(hunkLines.length, contextRadius * 2 + 12)
        const visible = hunkLines.slice(0, cap)
        slices.push({
          id: `hunk-${idx}`,
          header: currentHeader,
          hiddenBefore: 0,
          lines: visible,
          hiddenAfter: Math.max(0, hunkLines.length - visible.length),
        })
      } else {
        const markedIndices = hunkLines.map((l, i) => (l.isMarked ? i : -1)).filter((i) => i >= 0)
        if (markedIndices.length > 0) {
          const start = Math.max(0, Math.min(...markedIndices) - contextRadius)
          const end = Math.min(hunkLines.length, Math.max(...markedIndices) + contextRadius + 1)
          slices.push({
            id: `hunk-marked-${idx}`,
            header: currentHeader,
            hiddenBefore: start,
            lines: hunkLines.slice(start, end),
            hiddenAfter: Math.max(0, hunkLines.length - end),
          })
        }
      }
      hunkLines = []
    }

    rawLines.forEach((line, idx) => {
      if (line.startsWith('diff --git ') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
        return
      }
      const hunkMatch = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/.exec(line)
      if (hunkMatch) {
        flushHunk(idx)
        oldLn = Number(hunkMatch[1])
        newLn = Number(hunkMatch[2])
        currentHeader = line
        return
      }
      if (!currentHeader) return
      if (line.startsWith('+')) {
        const marked = isLineMarked(parsedMarks, 'R', newLn)
        hunkLines.push({ type: 'add', oldLine: null, newLine: newLn, text: line.slice(1), isMarked: marked })
        newLn += 1
      } else if (line.startsWith('-')) {
        const marked = isLineMarked(parsedMarks, 'L', oldLn)
        hunkLines.push({ type: 'del', oldLine: oldLn, newLine: null, text: line.slice(1), isMarked: marked })
        oldLn += 1
      } else if (line.startsWith(' ') || line === '') {
        const marked = isLineMarked(parsedMarks, 'R', newLn) || isLineMarked(parsedMarks, 'L', oldLn)
        hunkLines.push({ type: 'context', oldLine: oldLn, newLine: newLn, text: line.startsWith(' ') ? line.slice(1) : line, isMarked: marked })
        oldLn += 1
        newLn += 1
      }
    })
    flushHunk(rawLines.length)

    // Fallback if marked lines resided outside diff hunks in full file content
    if (slices.length > 0) return slices
  }

  if (content) {
    const fileLines = content.split('\n')
    const allMapped: MobileEvidenceLine[] = fileLines.map((text, i) => {
      const ln = i + 1
      return {
        type: 'context',
        oldLine: ln,
        newLine: ln,
        text,
        isMarked: isLineMarked(parsedMarks, 'R', ln) || isLineMarked(parsedMarks, 'L', ln),
      }
    })
    if (expandAll) {
      return [{ id: 'file-full', header: `1..${allMapped.length}`, hiddenBefore: 0, lines: allMapped, hiddenAfter: 0 }]
    }
    const markedIdx = allMapped.map((l, i) => (l.isMarked ? i : -1)).filter((i) => i >= 0)
    const start = markedIdx.length > 0 ? Math.max(0, Math.min(...markedIdx) - contextRadius) : 0
    const end = markedIdx.length > 0 ? Math.min(allMapped.length, Math.max(...markedIdx) + contextRadius + 1) : Math.min(allMapped.length, 30)
    return [
      {
        id: 'file-slice',
        header: `Lines ${start + 1}..${end}`,
        hiddenBefore: start,
        lines: allMapped.slice(start, end),
        hiddenAfter: Math.max(0, allMapped.length - end),
      },
    ]
  }

  return []
}
