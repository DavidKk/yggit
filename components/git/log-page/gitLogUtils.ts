import type { SharedLinkTargetInfo } from '@/components/git/EdgeFolderPickerDemo'
import { gitFileKind } from '@/components/git/fileKind'
import { buildPendingCommitPlaceholder } from '@/lib/git/history-segments'
import { syncLocalWorktreePref } from '@/lib/git/local-worktree-pref'
import { type GitShareViewMode, makeShareUrl, parseGitShareViewMode, type RepositoryPersistence } from '@/lib/git/resolver'
import { GIT_WORKTREE_COMMIT, GIT_WORKTREE_HASH, type GitCommit, type GitLogView, type GitProjectView, type GitSelection, gitStashAsCommit } from '@/lib/git/types'
import { readGitUiPref, repoPrefKey, writeGitUiPref } from '@/lib/git/ui-prefs'

export type GitLogPageProps = {
  initial: GitLogView | { error: string; repo: string }
  initialPendingLoad?: boolean
  initialSharedTarget?: SharedLinkTargetInfo | null
  initialCommitHash?: string
  initialFilePath?: string
  initialFileView?: GitShareViewMode
  initialMarkedLines?: string
  initialSoloBranch?: string
  initialPersistence?: RepositoryPersistence
}

export function readInitialUrlFileView(initialFileView?: GitShareViewMode): GitShareViewMode | undefined {
  if (initialFileView) return initialFileView
  if (typeof window === 'undefined') return undefined
  return parseGitShareViewMode(new URLSearchParams(window.location.search).get('view'))
}

export function resolveGitShareView({
  selectedHash,
  selectedFile,
  conflictViewActive,
  conflictViewMode,
  fileDetailTab,
  fileViewMode,
  filePanelType,
}: {
  selectedHash: string
  selectedFile: string
  conflictViewActive: boolean
  conflictViewMode: '3way' | 'remerge'
  fileDetailTab: 'diff' | 'history' | 'blame'
  fileViewMode?: 'file' | 'diff'
  filePanelType?: 'history' | 'blame'
}): GitShareViewMode | undefined {
  if (!selectedHash) return undefined
  if (filePanelType) return filePanelType
  if (conflictViewActive) return conflictViewMode === 'remerge' ? 'remerge' : 'conflict'
  if (!selectedFile) return undefined
  if (fileDetailTab === 'history' || fileDetailTab === 'blame') return fileDetailTab
  if (fileViewMode) return fileViewMode
  const kind = gitFileKind(selectedFile)
  return kind === 'markdown' || kind === 'svg' || kind === 'image' ? 'file' : 'diff'
}

export const SIDEBAR_MIN = 200
export const TREE_MIN = 220
export const MAIN_MIN = 240

export function isGitSelection(value: unknown): value is GitSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as { kind?: unknown; name?: unknown; path?: unknown }
  if (item.kind === 'all') return true
  if (item.kind === 'local' || item.kind === 'remote' || item.kind === 'tag' || item.kind === 'stash') return typeof item.name === 'string'
  if (item.kind === 'worktree') return typeof item.path === 'string'
  return false
}

export function isError(value: GitLogPageProps['initial']): value is { error: string; repo: string } {
  return 'error' in value
}

export function repoName(path: string, displayPath?: string): string {
  const target = displayPath || path
  const parts = target.split('/').filter(Boolean)
  return parts[parts.length - 1] || target
}

export function selectionFor(view: GitLogView): GitSelection {
  const current = view.branches.find((branch) => branch.current) || view.branches.find((branch) => branch.name === view.branch)
  return current ? { kind: 'local', name: current.name } : { kind: 'all' }
}

export function highlightOf(view: GitLogView, selection: GitSelection): string {
  if (selection.kind === 'local' || selection.kind === 'remote' || selection.kind === 'tag' || selection.kind === 'stash') return selection.name
  if (selection.kind === 'worktree') return view.worktrees.find((entry) => entry.path === selection.path)?.branch || ''
  return ''
}

export function isSameCommitHash(a?: string | null, b?: string | null): boolean {
  const left = a?.trim().toLowerCase() || ''
  const right = b?.trim().toLowerCase() || ''
  if (!left || !right) return false
  if (left === right) return true
  const minLen = Math.min(left.length, right.length)
  return minLen >= 6 && (left.startsWith(right) || right.startsWith(left))
}

export function matchesFileStateKey(entryKey: string, selectedHash: string, selectedFile: string): boolean {
  if (!entryKey || !selectedFile) return false
  if (entryKey === `${selectedHash}:${selectedFile}`) return true
  const sep = entryKey.indexOf(':')
  if (sep <= 0) return false
  return entryKey.slice(sep + 1) === selectedFile && isSameCommitHash(entryKey.slice(0, sep), selectedHash)
}

export function findMatchingCommitHash(commits: ReadonlyArray<GitCommit>, rawHash?: string): string | undefined {
  const needle = rawHash?.trim().toLowerCase()
  if (!needle) return undefined
  const hit = commits.find((c) => c.hash.toLowerCase() === needle || c.short.toLowerCase() === needle || c.hash.toLowerCase().startsWith(needle))
  return hit?.hash
}

export function syncApplyViewUrl({
  next,
  projects,
  isRepoSwitch,
  shouldResetFileState,
  locatedHash,
  selectedHash,
  selectedFile,
  markedLines,
  shareView,
  worktreeScope,
  branch,
}: {
  next: GitLogView
  projects: GitProjectView[]
  isRepoSwitch: boolean
  shouldResetFileState?: boolean
  locatedHash?: string
  selectedHash?: string
  selectedFile?: string
  markedLines?: string
  shareView?: GitShareViewMode
  worktreeScope?: 'unstaged' | 'staged'
  branch?: string
}) {
  if (typeof window === 'undefined') return
  syncLocalWorktreePref(next)
  window.dispatchEvent(new CustomEvent('yggit:clear_searches', { detail: { repo: next.repo } }))
  const matchProject = projects.find((p) => p.localPath === next.repo || p.id === next.repo || (next.repo && p.localPath && next.repo.endsWith(p.localPath)))
  const remoteUrl = matchProject?.httpsUrl || next.remoteUrl || next.remoteSources?.find((r) => r.name === 'origin')?.url || next.remoteSources?.[0]?.url
  const resetFileInUrl = shouldResetFileState ?? isRepoSwitch
  const effectiveHash = locatedHash || (isRepoSwitch ? undefined : selectedHash || undefined)
  const canonical = makeShareUrl(remoteUrl || next.repo, {
    remoteUrl,
    hash: effectiveHash,
    file: resetFileInUrl ? undefined : selectedFile || undefined,
    view: resetFileInUrl ? undefined : shareView,
    markedLines: resetFileInUrl ? undefined : markedLines || undefined,
    scope: resetFileInUrl ? undefined : worktreeScope,
    branch: isRepoSwitch ? undefined : branch,
  })
  const currentTarget = `${window.location.pathname}${window.location.search}`
  if (canonical && currentTarget !== canonical) {
    window.history.replaceState(window.history.state, '', canonical)
  }
}

export function prepareAppliedGitLogView({
  next,
  prevRepo,
  rawLocate,
  projects,
  selectedHash,
  selectedFile,
  markedLines,
  shareView,
  worktreeScope,
  branch,
}: {
  next: GitLogView
  prevRepo?: string
  rawLocate?: string
  projects: GitProjectView[]
  selectedHash?: string
  selectedFile?: string
  markedLines?: string
  shareView?: GitShareViewMode
  worktreeScope?: 'unstaged' | 'staged'
  branch?: string
}) {
  const isRepoSwitch = Boolean(prevRepo && prevRepo !== next.repo && !prevRepo.includes(next.repo) && !next.repo.includes(prevRepo))
  const nextSelection = readGitUiPref(repoPrefKey(next.repo, 'selection'), isGitSelection) || selectionFor(next)
  const locatedHash = findMatchingCommitHash(next.commits, rawLocate)
  const preserveCommitFile = !isRepoSwitch && Boolean(rawLocate && isSameCommitHash(selectedHash, locatedHash || rawLocate))
  const shouldResetFileState = isRepoSwitch || (Boolean(locatedHash) && !preserveCommitFile)
  writeGitUiPref(repoPrefKey(next.repo, 'sectionQueries'), {})
  syncApplyViewUrl({ next, projects, isRepoSwitch, shouldResetFileState, locatedHash, selectedHash, selectedFile, markedLines, shareView, worktreeScope, branch })
  return { isRepoSwitch, shouldResetFileState, nextSelection, locatedHash }
}

export function resolveBaseSelectedCommit(view: GitLogView | null, commits: GitCommit[], selectedHash: string, selection: GitSelection): GitCommit | null {
  if (selectedHash === GIT_WORKTREE_HASH) return GIT_WORKTREE_COMMIT
  const selectedStash = view?.stashes.find((item) => item.hash === selectedHash)
  if (selectedStash) return gitStashAsCommit(selectedStash)
  const matchedCommit = commits.find((commit) => commit.hash === selectedHash || (selectedHash && selectedHash.length >= 6 && commit.hash.startsWith(selectedHash)))
  return matchedCommit || buildPendingCommitPlaceholder(view, selectedHash, selection)
}
