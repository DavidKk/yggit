import { requestEdgeGitAuth } from '@/lib/git/edge-auth'
import { consumeGitRecoveryFault } from '@/lib/git/git-recovery-debug'
import { buildLocalDriverError, LocalActionRecoveryError, type LocalAuthRequiredDetails, type LocalPermissionRequiredDetails } from '@/lib/git/recovery-types'

export type LocalPermissionResolutionResult =
  { action: 'retry' } | { action: 'manual_path'; manualPath: string } | { action: 'unlink_local' } | { action: 'switch_project' } | { action: 'cancel' }

export interface LocalPermissionPromptRequest {
  id: string
  details: LocalPermissionRequiredDetails
  message: string
}

export type LocalPermissionPromptHandler = (request: LocalPermissionPromptRequest) => Promise<LocalPermissionResolutionResult>

let localPermHandler: LocalPermissionPromptHandler | null = null
let localPermQueue: Promise<unknown> = Promise.resolve()
const inFlightPermByKey = new Map<string, Promise<LocalPermissionResolutionResult>>()

function buildPermDedupKey(details: LocalPermissionRequiredDetails): string {
  const target = (details.targetPath || details.projectId || '').trim().replace(/\/+$/, '')
  if (!target) return ''
  return `${details.reason || 'permission_denied'}:${target}`
}

/** Register the active UI modal handler for LOCAL OS/Finder permission errors. */
export function registerLocalPermissionHandler(handler: LocalPermissionPromptHandler): () => void {
  localPermHandler = handler
  return () => {
    if (localPermHandler === handler) {
      localPermHandler = null
    }
  }
}

export function hasLocalPermissionHandler(): boolean {
  return localPermHandler !== null
}

/**
 * Open the LOCAL permission / path re-authorization modal.
 * Concurrent calls for the same `targetPath` share a single in-flight modal Promise
 * so React StrictMode or parallel hooks never stack duplicate prompts or toasts.
 */
export async function requestLocalPermissionResolution(details: LocalPermissionRequiredDetails, message: string): Promise<LocalPermissionResolutionResult> {
  if (!localPermHandler) {
    return { action: 'cancel' }
  }
  const dedupKey = buildPermDedupKey(details)
  if (dedupKey) {
    const existing = inFlightPermByKey.get(dedupKey)
    if (existing) return existing
  }

  const run = localPermQueue.then(() => {
    if (!localPermHandler) return { action: 'cancel' } as LocalPermissionResolutionResult
    return localPermHandler({
      id: `local-perm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      details,
      message,
    })
  })
  const tracked = run.finally(() => {
    if (dedupKey && inFlightPermByKey.get(dedupKey) === tracked) {
      inFlightPermByKey.delete(dedupKey)
    }
  })
  if (dedupKey) {
    inFlightPermByKey.set(dedupKey, tracked)
  }
  localPermQueue = tracked.catch(() => undefined)
  return tracked
}

/**
 * Prompt the user to re-pick / re-authorize a local repository directory when its stored `localPath`
 * can no longer be found on disk (moved, renamed, deleted, or lacking OS folder permission).
 */
export async function promptMissingLocalRepoRecovery(params: {
  targetPath: string
  message?: string
  projectId?: string
  projectName?: string
  remoteUrl?: string
}): Promise<LocalPermissionResolutionResult> {
  const cleanPath = params.targetPath.trim()
  return requestLocalPermissionResolution(
    {
      kind: 'local_permission',
      reason: 'missing_repo',
      permissionScope: 'files_and_folders',
      targetPath: cleanPath,
      projectId: params.projectId,
      projectName: params.projectName,
      remoteUrl: params.remoteUrl,
      hostProcessHint: 'Yggit',
      canRevealTarget: false,
      allowManualPathInput: true,
    },
    params.message || `无法找到指定的 Git 仓库: ${cleanPath}`
  )
}

/** Dispatch the global event to open the top-left project switcher menu. */
export function openWorkspaceProjectMenu(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yggit:open_project_menu'))
  }
}

async function saveLocalCredentialRequest(params: {
  protocol: 'https' | 'http'
  host: string
  path?: string
  username: string
  password: string
  remember: boolean
}): Promise<{ ephemeralTokenId?: string }> {
  const res = await fetch('/api/git/local-credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
  const data = (await res.json()) as { ok?: boolean; ephemeralTokenId?: string; error?: unknown }
  if (!res.ok || data.ok === false) {
    throw buildLocalDriverError(data, 'Failed to save Git credential')
  }
  return { ephemeralTokenId: data.ephemeralTokenId }
}

/**
 * Execute a LOCAL Git/workspace call with automatic UI modal recovery for Keychain/PAT auth,
 * SSH auth retry/HTTPS fallback, and OS/Finder directory permission errors (retrying at most once).
 */
export async function executeWithLocalRecovery<T>(
  operationFn: (ephemeralCredentialId?: string) => Promise<T>,
  options: {
    repo?: string
    onUpdateRemoteUrl?: (repo: string, remoteName: string, url: string) => Promise<unknown>
    onCommittedPushOnlyRetry?: (ephemeralCredentialId?: string) => Promise<T>
    onManualPath?: (manualPath: string) => Promise<T>
  } = {}
): Promise<T> {
  try {
    const simulatedFault = consumeGitRecoveryFault(['local_https_auth', 'local_ssh_auth', 'local_perm_automation', 'local_perm_files'])
    if (simulatedFault === 'local_https_auth') {
      throw new LocalActionRecoveryError('AUTH_REQUIRED', 'Debug simulation: remote HTTPS authentication required (401).', {
        kind: 'https_auth',
        operation: 'push',
        remoteName: 'origin',
        remoteUrl: 'https://github.com/octocat/hello-world.git',
        protocol: 'https',
        host: 'github.com',
        path: 'octocat/hello-world.git',
        defaultUsername: 'x-access-token',
        useHttpPath: false,
      })
    }
    if (simulatedFault === 'local_ssh_auth') {
      throw new LocalActionRecoveryError('SSH_AUTH_FAILED', 'Debug simulation: Permission denied (publickey).', {
        kind: 'ssh_auth',
        operation: 'push',
        remoteName: 'origin',
        remoteUrl: 'git@github.com:octocat/hello-world.git',
        suggestedHttpsUrl: 'https://github.com/octocat/hello-world.git',
        protocol: 'ssh',
        host: 'github.com',
        defaultUsername: 'git',
        useHttpPath: false,
      })
    }
    if (simulatedFault === 'local_perm_automation' || simulatedFault === 'local_perm_files') {
      const isAuto = simulatedFault === 'local_perm_automation'
      throw new LocalActionRecoveryError(
        'LOCAL_PERMISSION_REQUIRED',
        isAuto ? 'Debug simulation: macOS Automation (-1743) permission required.' : 'Debug simulation: EPERM accessing repository directory.',
        {
          kind: 'local_permission',
          permissionScope: isAuto ? 'automation' : 'files_and_folders',
          hostProcessHint: 'Node.js / Electron',
          targetPath: options.repo || '/Users/demo/repo',
          canRevealTarget: true,
          allowManualPathInput: true,
        }
      )
    }
    return await operationFn()
  } catch (err) {
    if (!(err instanceof LocalActionRecoveryError)) {
      throw err
    }

    if (err.code === 'LOCAL_PERMISSION_REQUIRED' && err.details.kind === 'local_permission') {
      const resolution = await requestLocalPermissionResolution(err.details, err.message)
      if (resolution.action === 'retry') {
        return await operationFn()
      }
      if (resolution.action === 'manual_path' && options.onManualPath) {
        return await options.onManualPath(resolution.manualPath)
      }
      if (resolution.action === 'switch_project') {
        openWorkspaceProjectMenu()
      }
      throw new Error('Operation cancelled by user')
    }

    if ((err.code === 'AUTH_REQUIRED' || err.code === 'SSH_AUTH_FAILED') && err.details.kind !== 'local_permission') {
      const authDetails = err.details as LocalAuthRequiredDetails
      const response = await requestEdgeGitAuth({
        id: `local-${authDetails.operation}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        mode: 'local',
        protocol: authDetails.protocol,
        localSshFallback: authDetails.kind === 'ssh_auth',
        operation: authDetails.operation,
        remoteName: authDetails.remoteName,
        remoteUrl: authDetails.remoteUrl,
        origin: `${authDetails.protocol === 'http' ? 'http' : 'https'}://${authDetails.host}`,
        host: authDetails.host,
        path: authDetails.path,
        defaultUsername: authDetails.defaultUsername,
        suggestedHttpsUrl: authDetails.suggestedHttpsUrl,
        isRetry: authDetails.kind === 'https_auth' && /authentication failed|401|403|access denied|invalid/i.test(err.message),
        reason: err.message,
      })

      if (response.cancelled) {
        if (authDetails.committedHash) {
          throw new Error(`Committed locally (${authDetails.committedHash.slice(0, 7)}), push cancelled by user`)
        }
        throw new Error('Authentication cancelled by user')
      }

      if (response.sshRetryOnly) {
        if (authDetails.committedHash && options.onCommittedPushOnlyRetry) {
          return await options.onCommittedPushOnlyRetry()
        }
        return await operationFn()
      }

      const targetUrl = response.overrideUrl?.trim() || authDetails.suggestedHttpsUrl || authDetails.remoteUrl
      if (authDetails.kind === 'ssh_auth' && response.overrideUrl?.trim() && options.repo && options.onUpdateRemoteUrl) {
        await options.onUpdateRemoteUrl(options.repo, authDetails.remoteName, response.overrideUrl.trim())
      }

      let parsedProtocol: 'https' | 'http' = authDetails.protocol === 'http' ? 'http' : 'https'
      let parsedHost = authDetails.host
      let parsedPath = authDetails.useHttpPath ? authDetails.path : undefined
      try {
        const parsed = new URL(targetUrl)
        parsedProtocol = parsed.protocol === 'http:' ? 'http' : 'https'
        parsedHost = parsed.host.toLowerCase()
        if (authDetails.useHttpPath) {
          parsedPath = parsed.pathname.replace(/^\/+/, '')
        }
      } catch {
        // Keep server-provided host/protocol fallback
      }

      const saved = await saveLocalCredentialRequest({
        protocol: parsedProtocol,
        host: parsedHost,
        path: parsedPath,
        username: response.username,
        password: response.password,
        remember: response.remember,
      })

      if (authDetails.committedHash && options.onCommittedPushOnlyRetry) {
        return await options.onCommittedPushOnlyRetry(saved.ephemeralTokenId)
      }
      return await operationFn(saved.ephemeralTokenId)
    }

    throw err
  }
}
