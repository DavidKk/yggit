import { getGitDriver, type GitDriverMode, type GitWriteTarget, type ProjectGitAction } from '@/lib/git/driver'
import { getDirectoryHandle, verifyHandlePermission } from '@/lib/git/indexeddb-handles'
import { projectDisplayName } from '@/lib/git/project-access'
import { GIT_WORKTREE_HASH, type GitLogView } from '@/lib/git/types'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'
import { parseGitHubRepo } from '@/services/git/remote-provider'

export type AgentProject = {
  mode: GitDriverMode
  view: GitLogView
  confirmWrite: (action: ProjectGitAction, target: string, branch: string) => Promise<boolean>
  refresh: (isActive: () => boolean) => Promise<void>
}

export function localGitDirectory(project: AgentProject | null): string | undefined {
  if (project?.mode !== 'local') return undefined
  const { repo } = project.view
  return /^(?:\/(?!\/)|[a-z]:[/\\]|\\\\)/i.test(repo) ? repo : undefined
}

export async function canWriteEdgeRepository(mode: GitDriverMode, repo: string): Promise<boolean> {
  if (mode !== 'edge' || !repo.startsWith('edge_')) return false
  try {
    const handle = await getDirectoryHandle(repo)
    return Boolean(handle && typeof handle.queryPermission === 'function' && (await verifyHandlePermission(handle, 'readwrite')))
  } catch {
    return false
  }
}

function safeRemote(url: string): string | undefined {
  if (!url) return undefined
  try {
    const remote = new URL(url)
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(remote.protocol)) return undefined
    remote.username = ''
    remote.password = ''
    remote.search = ''
    remote.hash = ''
    return remote.toString()
  } catch {
    const scp = /^(?:[^@\s/:]+@)?([\w.-]+):([^?#\s]+)$/.exec(url)
    return scp ? `ssh://${scp[1]}/${scp[2].replace(/^\/+/, '')}` : undefined
  }
}

function workspaceStats(files: Awaited<ReturnType<typeof workspaceFiles>> | undefined) {
  if (!files) return undefined
  return {
    clean: files.length === 0,
    changedFiles: files.length,
    stagedFiles: files.filter(({ staged }) => staged).length,
    unstagedFiles: files.filter(({ unstaged }) => unstaged !== false).length,
    files: files.slice(0, 100),
    truncated: files.length > 100,
  }
}

async function workspaceFiles(project: AgentProject) {
  const { mode, view } = project
  const changes = await getGitDriver(mode).readCommitDiff({ repo: view.repo, hash: GIT_WORKTREE_HASH })
  return changes.files
}

async function projectContext(project: AgentProject) {
  const { mode, view } = project
  const driver = getGitDriver(mode)
  const repositoryPath = localGitDirectory(project)
  const mounted = mode === 'edge' && view.repo.startsWith('edge_')
  const [catalog, files] = await Promise.all([driver.getProjects().catch(() => undefined), repositoryPath || mounted ? workspaceFiles(project).catch(() => undefined) : undefined])
  const sources = view.remoteSources?.length ? view.remoteSources : view.remoteUrl ? [{ name: 'origin', url: view.remoteUrl }] : []
  const hasWorkingTree = Boolean(repositoryPath || mounted)
  const current = view.branches.find(({ current }) => current)
  const currentWorktree = view.worktrees.find(({ current }) => current)
  const remotes = sources.flatMap(({ name, url }) => {
    const sanitized = safeRemote(url)
    return sanitized ? [{ name, url: sanitized }] : []
  })
  return {
    mode,
    name: projectDisplayName(view, catalog?.projects ?? []),
    source: repositoryPath ? 'local' : mounted ? 'browser-directory' : 'remote',
    repositoryPath,
    directoryName: mounted ? view.displayPath : undefined,
    currentBranch: hasWorkingTree ? current?.name || view.head || undefined : undefined,
    headCommit: hasWorkingTree ? view.headOid || currentWorktree?.head || current?.tip || undefined : undefined,
    defaultBranch: hasWorkingTree ? undefined : view.branch || undefined,
    remotes,
    worktrees: hasWorkingTree ? view.worktrees.map(({ path, ...tree }) => ({ ...tree, ...(repositoryPath ? { path } : {}) })) : undefined,
    workspace: workspaceStats(files),
  }
}

const commitProperty = { type: 'string', description: 'Full commit object ID.', pattern: '^[a-fA-F0-9]{40}$' }
const pathProperty = { type: 'string', description: 'Exact repository-relative file path.' }
const branchProperty = { type: 'string', description: 'Local branch name.' }
const readHints = { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false }
const writeHints = { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true }
const busyRepositories = new Set<string>()
const diffFileLimit = 100
const diffTextLimit = 64_000

function isCommit(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value)
}

function resolveCommitInput(project: AgentProject, value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (/^[a-f0-9]{40}$/i.test(trimmed)) return trimmed
  if (/^[a-f0-9]{4,39}$/i.test(trimmed)) {
    const lower = trimmed.toLowerCase()
    const match = project.view.commits.find((c) => c.hash.toLowerCase().startsWith(lower))
    if (match) return match.hash
  }
  return null
}

function isFile(value: unknown): value is string {
  return typeof value === 'string' && !/[\u0000\\]/.test(value) && value.split('/').every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

function isBranch(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 255 &&
    !value.startsWith('-') &&
    !value.startsWith('refs/') &&
    value !== 'HEAD' &&
    !/[\s~^:?*[\]\\\u0000-\u001f\u007f]|\.\.|@\{/.test(value) &&
    value !== '@' &&
    value.split('/').every((part) => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'))
  )
}

export function buildAgentProjectTools(getProject: () => AgentProject | null, mode: GitDriverMode, repo: string, writable: boolean): WebMcpToolDefinition[] {
  const driver = getGitDriver(mode)
  const isActive = () => {
    const project = getProject()
    return project?.mode === mode && project.view.repo === repo
  }
  const stale = () => webMcpError('context_stale', 'The active Git repository has changed.')
  const invalid = (message: string) => webMcpError('invalid_input', message)

  function define(
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    run: (project: AgentProject, input: Record<string, unknown>) => unknown,
    annotations = readHints
  ): WebMcpToolDefinition {
    return {
      name: `yggit_${name}`,
      description,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
      annotations,
      async execute(input) {
        const project = getProject()
        if (!project || !isActive()) return stale()
        try {
          const result = await run(project, input ?? {})
          return isActive() ? result : stale()
        } catch {
          return isActive() ? webMcpError('git_operation_failed', 'The Git operation failed. Check the repository and its permissions.') : stale()
        }
      },
    }
  }

  const tools = [
    define(
      'get_project_context',
      'Read the active Git project name, runtime, local Git working directory when available, branch, remotes, and workspace status.',
      {},
      [],
      async (project) => ({ ok: true, project: await projectContext(project) })
    ),
  ]
  const mounted = repo.startsWith('edge_')
  if (mode !== 'edge' || (!mounted && !parseGitHubRepo(repo))) return tools

  tools.push(
    define('list_git_branches', 'List local and remote-tracking branches in the active repository.', {}, [], (project) => ({
      ok: true,
      branches: project.view.branches,
      remoteBranches: project.view.remotes,
    })),
    define(
      'read_git_diff',
      'Read a commit diff by full object ID. In a mounted repository use WORKTREE for pending changes.',
      { hash: { type: 'string' }, path: pathProperty },
      ['hash'],
      async (project, { hash, path }) => {
        const resolvedHash = mounted && hash === GIT_WORKTREE_HASH ? GIT_WORKTREE_HASH : resolveCommitInput(project, hash)
        const rawPath = typeof path === 'string' ? path.trim() : undefined
        const normalizedPath =
          rawPath && rawPath !== '.' && rawPath !== '/' && rawPath !== '*' && rawPath !== '**' && !rawPath.includes('*') && rawPath.toLowerCase() !== 'all' ? rawPath : undefined
        if (!resolvedHash || (normalizedPath !== undefined && !isFile(normalizedPath))) {
          return invalid('Provide a commit hash (or WORKTREE) and an optional repository-relative file path.')
        }
        const changes = await driver.readCommitDiff({ repo, hash: resolvedHash, file: normalizedPath })
        const files = changes.files.slice(0, diffFileLimit)
        let patch = changes.patch
        let truncated = changes.truncated || changes.files.length > files.length
        if (mounted && normalizedPath === undefined && resolvedHash !== GIT_WORKTREE_HASH && !patch) {
          for (const file of files) {
            if (patch.length >= diffTextLimit) {
              truncated = true
              break
            }
            const diff = await driver.readCommitDiff({ repo, hash: resolvedHash, file: file.path })
            patch += diff.patch
            truncated ||= diff.truncated
          }
        }
        return {
          ok: true,
          hash: changes.hash,
          files,
          patch: patch.slice(0, diffTextLimit),
          truncated: truncated || patch.length > diffTextLimit,
        }
      }
    ),
    define(
      'read_git_file',
      'Read a text file from a commit in the active repository.',
      { hash: { type: 'string', description: 'Commit object ID or abbreviated SHA prefix.' }, path: pathProperty },
      ['hash', 'path'],
      async (project, { hash, path }) => {
        const resolvedHash = resolveCommitInput(project, hash)
        if (!resolvedHash || !isFile(path)) return invalid('Provide a commit hash and a repository-relative file path.')
        const { content, binary } = await driver.readBlob({ repo, hash: resolvedHash, path })
        return { ok: true, binary, content: content.slice(0, 64_000), truncated: content.length > 64_000 }
      }
    )
  )
  const readSnapshot = driver.readWriteSnapshot?.bind(driver)
  if (!mounted || !writable || !readSnapshot) return tools

  async function write(project: AgentProject, target: GitWriteTarget, summary: string, run: () => Promise<{ ok: boolean; message: string }>) {
    if (busyRepositories.has(repo)) return webMcpError('operation_pending', 'A Git operation is already pending for this repository.')
    busyRepositories.add(repo)
    try {
      if (!(await canWriteEdgeRepository(mode, repo))) return webMcpError('permission_denied', 'Browser write access to this repository is required.')
      if (!isActive()) return stale()
      const state = await readSnapshot!(repo, target)
      if (!state.available) return webMcpError('target_changed', 'The Git operation target is unavailable or the working tree does not meet its requirements.')
      if (!isActive()) return stale()
      const details = target.action === 'commit' ? `${summary}\n\n${state.staged.join('\n')}` : summary
      const confirmed = await project.confirmWrite(target.action, details, state.head)
      if (!isActive()) return stale()
      if (!confirmed) return webMcpError('cancelled', 'The user declined the Git operation.')
      if (!(await canWriteEdgeRepository(mode, repo))) return webMcpError('permission_denied', 'Browser write access to this repository was revoked.')
      if (!isActive()) return stale()
      const next = await readSnapshot!(repo, target)
      if (!next.available || state.fingerprint !== next.fingerprint) {
        return webMcpError('target_changed', 'The branch, index, or target files changed while confirmation was open.')
      }
      if (!(await canWriteEdgeRepository(mode, repo))) return webMcpError('permission_denied', 'Browser write access to this repository was revoked.')
      if (!isActive()) return stale()
      try {
        return await run()
      } finally {
        await project.refresh(isActive).catch(() => undefined)
      }
    } finally {
      busyRepositories.delete(repo)
    }
  }

  tools.push(
    define(
      'checkout_git_branch',
      'Check out an existing local branch after the user confirms in Yggit.',
      { branch: branchProperty, hash: commitProperty },
      ['branch', 'hash'],
      (project, { branch, hash }) => {
        if (!isBranch(branch) || !isCommit(hash)) return invalid('Provide a local branch and its full tip object ID.')
        return write(project, { action: 'checkout', branch, oid: hash, paths: [] }, `${branch} (${hash})`, () => driver.checkoutBranch(repo, branch))
      },
      writeHints
    ),
    define(
      'create_git_branch',
      'Create a local branch at the specified commit after the user confirms in Yggit.',
      { branch: branchProperty, hash: commitProperty },
      ['branch', 'hash'],
      (project, { branch, hash }) => {
        if (!isBranch(branch) || !isCommit(hash)) return invalid('Provide a new local branch name and a full commit object ID.')
        return write(project, { action: 'branch', branch, oid: hash, paths: [] }, `${branch} (${hash})`, () => driver.createBranch(repo, branch, hash, false))
      },
      writeHints
    ),
    ...(['stage', 'unstage'] as const).map((action) =>
      define(
        `${action}_git_files`,
        `${action === 'stage' ? 'Stage' : 'Unstage'} specific working tree files after the user confirms in Yggit.`,
        { paths: { type: 'array', minItems: 1, maxItems: 100, items: pathProperty } },
        ['paths'],
        async (project, { paths }) => {
          if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100 || !paths.every(isFile)) return invalid('Provide 1–100 exact repository-relative file paths.')
          const unique = [...new Set<string>(paths)]
          return write(project, { action, paths: unique }, unique.join('\n'), () => driver[action](repo, unique))
        },
        writeHints
      )
    ),
    define(
      'commit_git_changes',
      'Commit currently staged changes after the user reviews them and confirms in Yggit.',
      { message: { type: 'string', minLength: 1, maxLength: 4096 } },
      ['message'],
      (project, { message }) => {
        if (typeof message !== 'string' || !message.trim() || message.length > 4096 || message.includes('\0'))
          return invalid('Provide a nonempty commit message of up to 4096 characters.')
        return write(project, { action: 'commit', paths: [] }, message, () => driver.commit(repo, message))
      },
      writeHints
    )
  )
  return tools
}
