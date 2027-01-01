import { gitFileKind, isPreviewableFileKind } from '@/components/git/fileKind'
import type { sidebarToolSource } from '@/components/git/sidebar/webmcp-tools'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import { GIT_WORKTREE_HASH, type GitCommit, type GitFileChange, type GitLogView } from '@/lib/git/types'
import { isBoolean, readGitUiPref, writeGitUiPref } from '@/lib/git/ui-prefs'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

export type FileViewerTab = 'diff' | 'history' | 'blame'
export type DiffViewport = 'group' | 'full' | 'split'
export type PreviewPane = 'preview' | 'code'

export interface GitFileViewerToolContext {
  mode: GitDriverMode
  source: ReturnType<typeof sidebarToolSource>
  view: GitLogView
  selected: GitCommit | null
  selectedHash: string
  selectedFile: string
  selectedStatus: string
  commitFiles: GitFileChange[]
  currentFileIndex: number
  fileDetailTab: FileViewerTab
  fileViewMode?: 'file' | 'diff'
  conflictViewActive: boolean
  conflictViewMode: '3way' | 'remerge'
  filePanel: { type: 'history' | 'blame'; path: string; hash?: string } | null
  conflict?: MergeConflictRecord
  selectCommitFile: (path: string, status: string, conflictRecord?: MergeConflictRecord) => void
  stepFile: (delta: number, conflictRecord?: MergeConflictRecord) => void
  closeFileViewer: () => void
  openConflictView: (hash?: string, file?: string) => void
  setConflictViewActive: (active: boolean) => void
  setConflictViewMode: (mode: '3way' | 'remerge') => void
  setFileDetailTab: (tab: FileViewerTab) => void
  setFileViewMode: (mode: 'file' | 'diff') => void
  setFilePanel: (panel: { type: 'history' | 'blame'; path: string; hash?: string } | null) => void
}

const isViewportPref = (v: unknown): v is DiffViewport => v === 'group' || v === 'full' || v === 'split'
const isPreviewPanePref = (v: unknown): v is PreviewPane => v === 'preview' || v === 'code'
const isCommitFileViewPref = (v: unknown): v is 'tree' | 'flat' | 'all' => v === 'tree' || v === 'flat' || v === 'all'

export function buildGitFileViewerTools(source: ReturnType<typeof sidebarToolSource>, getContext: () => GitFileViewerToolContext | null): WebMcpToolDefinition[] {
  const define = (
    name: string,
    description: string,
    readOnlyHint: boolean,
    inputSchema: Record<string, unknown>,
    run: (ctx: GitFileViewerToolContext, input: Record<string, unknown>) => unknown
  ): WebMcpToolDefinition => ({
    name: `yggit_${name}`,
    description,
    annotations: { readOnlyHint, untrustedContentHint: true, consequentialHint: false },
    inputSchema,
    execute(input) {
      const ctx = getContext()
      if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
      return run(ctx, input)
    },
  })

  return [
    define(
      'get_file_viewer_state',
      'Read the active right-hand commit file tree and file diff/preview/history/blame viewer state.',
      true,
      { type: 'object', properties: {}, additionalProperties: false },
      ({
        view,
        selected,
        selectedHash,
        selectedFile,
        selectedStatus,
        commitFiles,
        currentFileIndex,
        fileDetailTab,
        fileViewMode,
        conflictViewActive,
        conflictViewMode,
        filePanel,
        conflict,
      }) => {
        const activePath = filePanel?.path || selectedFile
        const kind = activePath ? gitFileKind(activePath) : null
        const previewKey = kind === 'svg' ? 'preview.svgPane' : 'preview.markdownPane'
        const activeView = filePanel
          ? filePanel.type
          : conflictViewActive
            ? 'conflict'
            : fileDetailTab !== 'diff'
              ? fileDetailTab
              : (fileViewMode ?? (kind && isPreviewableFileKind(kind) ? 'file' : 'diff'))
        return {
          repo: view.displayPath || view.repo,
          commitPanelOpen: Boolean(selected),
          selectedHash: selectedHash || null,
          isWorktree: selectedHash === GIT_WORKTREE_HASH,
          fileCount: commitFiles.length,
          currentFileIndex,
          conflictFiles: conflict?.conflictFiles ?? [],
          viewerOpen: filePanel ? 'standalone_file_panel' : selected && (selectedFile || (conflictViewActive && conflict)) ? 'file_diff' : 'none',
          selectedFile: activePath || null,
          selectedStatus: selectedStatus || null,
          activeView,
          conflictViewActive,
          conflictViewMode,
          diffViewport: readGitUiPref('diff.viewport', isViewportPref) ?? 'group',
          wordWrap: readGitUiPref('diff.wordWrap', isBoolean) ?? false,
          previewPane: readGitUiPref(previewKey, isPreviewPanePref) ?? 'preview',
          commitTreeView: readGitUiPref('commit.fileView', isCommitFileViewPref) ?? 'tree',
        }
      }
    ),
    define(
      'list_commit_files',
      'List changed files for the selected commit/worktree or a specified commit hash, including status, staged flags, and conflict markers.',
      true,
      {
        type: 'object',
        properties: {
          hash: { type: 'string', description: 'Optional commit hash or WORKTREE. Defaults to the currently selected commit.' },
          query: { type: 'string', description: 'Optional case-insensitive path substring filter.' },
          onlyConflicts: { type: 'boolean', default: false },
          staged: { type: 'boolean', description: 'When inspecting WORKTREE, filter by staged state.' },
          offset: { type: 'integer', minimum: 0, default: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        },
        additionalProperties: false,
      },
      async ({ mode, view, selectedHash, commitFiles, conflict }, input) => {
        const targetHash = typeof input?.hash === 'string' && input.hash.trim() ? input.hash.trim() : selectedHash
        if (!targetHash) return webMcpError('no_commit_selected', 'Select a commit or pass a commit hash to list its changed files.')
        const query = typeof input?.query === 'string' ? input.query.trim().toLowerCase() : ''
        const onlyConflicts = input?.onlyConflicts === true
        const stagedFilter = typeof input?.staged === 'boolean' ? input.staged : undefined
        const offset = typeof input?.offset === 'number' && Number.isInteger(input.offset) && input.offset >= 0 ? input.offset : 0
        const limit = typeof input?.limit === 'number' && Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 200 ? input.limit : 50

        let files = commitFiles
        if (targetHash !== selectedHash || files.length === 0) {
          const response = await getGitDriver(mode).readCommitDiff({ repo: view.repo, hash: targetHash, tree: true })
          files = response.files ?? []
        }

        const conflictSet = new Set(conflict?.conflictFiles ?? [])
        const conflictCounts = conflict?.conflictFileCounts ?? {}

        const filtered = files.filter((file) => {
          if (query && !file.path.toLowerCase().includes(query) && !file.oldPath.toLowerCase().includes(query)) return false
          if (onlyConflicts && !conflictSet.has(file.path)) return false
          if (stagedFilter !== undefined && Boolean(file.staged) !== stagedFilter) return false
          return true
        })

        return {
          hash: targetHash,
          totalFiles: files.length,
          totalMatching: filtered.length,
          offset,
          items: filtered.slice(offset, offset + limit).map((file) => ({
            path: file.path,
            oldPath: file.oldPath || undefined,
            status: file.status,
            staged: file.staged,
            unstaged: file.unstaged,
            hasConflict: conflictSet.has(file.path),
            conflictCount: conflictCounts[file.path] ?? undefined,
          })),
        }
      }
    ),
    define(
      'open_commit_file',
      'Open a file from the currently selected commit in the file diff, file preview, history, blame, or conflict view, and optionally adjust diff display settings.',
      false,
      {
        type: 'object',
        properties: {
          path: { type: 'string', minLength: 1 },
          view: { type: 'string', enum: ['file', 'diff', 'history', 'blame', 'conflict'] },
          conflictMode: { type: 'string', enum: ['3way', 'remerge'] },
          viewport: { type: 'string', enum: ['group', 'full', 'split'] },
          wordWrap: { type: 'boolean' },
          previewPane: { type: 'string', enum: ['preview', 'code'] },
        },
        additionalProperties: false,
      },
      (
        {
          selected,
          selectedHash,
          selectedFile,
          commitFiles,
          conflict,
          selectCommitFile,
          openConflictView,
          setConflictViewActive,
          setConflictViewMode,
          setFileDetailTab,
          setFileViewMode,
          setFilePanel,
        },
        input
      ) => {
        if (!selected) return webMcpError('no_commit_selected', 'Select a commit or worktree before opening a file.')
        const requestedPath = typeof input?.path === 'string' && input.path.trim() ? input.path.trim() : selectedFile
        if (!requestedPath) return webMcpError('invalid_input', 'Provide a file path from the selected commit.')

        const matchedFile = commitFiles.find((file) => file.path === requestedPath)
        const nextStatus = matchedFile?.status || 'M'
        if (commitFiles.length > 0 && !matchedFile) {
          return webMcpError('file_not_in_commit', `File "${requestedPath}" is not part of the selected commit.`)
        }

        const viewMode = typeof input?.view === 'string' ? input.view : undefined
        if (viewMode === 'conflict') {
          if (source === 'github-remote') {
            return webMcpError('unsupported', 'Conflict view is not supported for read-only GitHub repositories.')
          }
          setFilePanel(null)
          openConflictView(selectedHash, requestedPath)
          if (input?.conflictMode === '3way' || input?.conflictMode === 'remerge') {
            setConflictViewMode(input.conflictMode)
          }
        } else {
          setFilePanel(null)
          if (requestedPath !== selectedFile) {
            selectCommitFile(requestedPath, nextStatus, conflict)
          }
          if (viewMode === 'history' || viewMode === 'blame') {
            setConflictViewActive(false)
            setFileDetailTab(viewMode)
          } else if (viewMode === 'file' || viewMode === 'diff') {
            setConflictViewActive(false)
            setFileDetailTab('diff')
            setFileViewMode(viewMode)
          }
        }

        if (isViewportPref(input?.viewport)) writeGitUiPref('diff.viewport', input.viewport)
        if (typeof input?.wordWrap === 'boolean') writeGitUiPref('diff.wordWrap', input.wordWrap)
        if (isPreviewPanePref(input?.previewPane)) {
          const kind = gitFileKind(requestedPath)
          writeGitUiPref(kind === 'svg' ? 'preview.svgPane' : 'preview.markdownPane', input.previewPane)
        }

        return {
          ok: true,
          hash: selectedHash,
          path: requestedPath,
          status: nextStatus,
          view: viewMode ?? 'unchanged',
        }
      }
    ),
    define(
      'step_commit_file',
      'Navigate to the next or previous changed file in the selected commit, or close the open file/diff viewer.',
      false,
      {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['next', 'prev', 'close'] },
        },
        required: ['action'],
        additionalProperties: false,
      },
      ({ commitFiles, currentFileIndex, conflict, stepFile, closeFileViewer, setFilePanel }, input) => {
        const action = input?.action
        if (action === 'close') {
          setFilePanel(null)
          closeFileViewer()
          return { ok: true, action }
        }
        if (action !== 'next' && action !== 'prev') {
          return webMcpError('invalid_input', 'Action must be "next", "prev", or "close".')
        }
        if (commitFiles.length === 0) return webMcpError('no_commit_files', 'No changed files are loaded to step through.')
        if (commitFiles.length === 1) {
          return { ok: true, action, path: commitFiles[0].path, index: 0, fileCount: 1 }
        }
        const delta = action === 'next' ? 1 : -1
        const startIdx = currentFileIndex >= 0 ? currentFileIndex : 0
        const nextIdx = (startIdx + delta + commitFiles.length) % commitFiles.length
        const targetFile = commitFiles[nextIdx]
        stepFile(delta, conflict)
        return { ok: true, action, path: targetFile.path, index: nextIdx, fileCount: commitFiles.length }
      }
    ),
  ]
}
