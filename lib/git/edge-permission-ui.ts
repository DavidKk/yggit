import { getDriverMode } from '@/lib/git/driver'
import { isEdgePermissionError, reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import type { MessageKey, MessageParams } from '@/lib/i18n'
import { logError } from '@/lib/logger'

export interface NotificationActionOption {
  label: string
  onClick: () => void | Promise<void>
}

export interface GitErrorNotifier {
  error: (message: string, duration?: number, action?: NotificationActionOption) => void
}

export type GitTranslateFn = (key: MessageKey, params?: MessageParams) => string

export interface EdgeHandleReauthRequest {
  repoId: string
  repoName?: string
  mode: 'read' | 'readwrite'
  reason?: string
  /** Set when authorizing a linked Git worktree directory (accepts `.git` file or workspace parent folder). */
  allowWorktreeFile?: boolean
  parentRepoId?: string
  worktreeEntryName?: string
  onRetry?: () => Promise<void> | void
}

export type EdgeHandleReauthHandler = (request: EdgeHandleReauthRequest) => void

let handleReauthHandler: EdgeHandleReauthHandler | null = null

export function registerEdgeHandleReauthHandler(handler: EdgeHandleReauthHandler): () => void {
  handleReauthHandler = handler
  return () => {
    if (handleReauthHandler === handler) {
      handleReauthHandler = null
    }
  }
}

export function openEdgeHandleReauthModal(request: EdgeHandleReauthRequest): boolean {
  if (!handleReauthHandler) return false
  handleReauthHandler(request)
  return true
}

export interface NotifyGitWriteErrorOptions {
  err: unknown
  fallbackMessage: string
  repoId?: string
  notify: GitErrorNotifier
  t?: GitTranslateFn
  reauthorizeLabel?: string
  reauthorizeFailedMessage?: string
  onRetry?: () => Promise<void> | void
}

/** Translate known `/api/git-proxy` validation errors into localized user-facing messages. */
export function formatGitWriteErrorMessage(message: string, t?: GitTranslateFn): string {
  if (!t || !message) return message
  const hostMatch = message.match(/Host "([^"]+)" is not allowed in YGGIT_GIT_PROXY_ALLOWED_HOSTS/i)
  if (hostMatch?.[1]) {
    return t('git.errors.proxyHostNotAllowed', { host: hostMatch[1] }) || message
  }
  if (/Hosted demo only proxies public open-source repositories/i.test(message)) {
    return t('git.errors.proxyPublicRepoOnly') || message
  }
  if (/Git Smart HTTP proxy is disabled/i.test(message)) {
    return t('git.errors.proxyDisabled') || message
  }
  if (/Plaintext HTTP remotes are disabled in remote mode/i.test(message)) {
    return t('git.errors.proxyHttpDisabled') || message
  }
  const noUpstreamMatch = message.match(/NO_UPSTREAM_BRANCH:\s*Current branch "([^"]+)" has no upstream tracking branch/i)
  if (noUpstreamMatch?.[1]) {
    return t('git.errors.noUpstreamBranch', { branch: noUpstreamMatch[1] }) || message
  }
  const portMatch = message.match(/Non-standard port (\d+) is not allowed/i)
  if (portMatch?.[1]) {
    return t('git.errors.proxyPortNotAllowed', { port: portMatch[1] }) || message
  }
  return message
}

/**
 * Show a git write error modal (or fallback toast action) when running in Edge mode
 * and browser permissions/handles expired or could not be found.
 */
export function notifyGitWriteError({ err, fallbackMessage, repoId, notify, t, reauthorizeLabel, reauthorizeFailedMessage, onRetry }: NotifyGitWriteErrorOptions): void {
  const rawMessage = err instanceof Error ? err.message : fallbackMessage
  const message = formatGitWriteErrorMessage(rawMessage, t)
  if (getDriverMode() === 'edge' && repoId && isEdgePermissionError(err)) {
    if (
      openEdgeHandleReauthModal({
        repoId,
        mode: 'readwrite',
        reason: message,
        onRetry,
      })
    ) {
      return
    }

    const label = reauthorizeLabel || t?.('git.project.reauthorizeWrite') || 'Re-authorize write'
    const failedMsg = reauthorizeFailedMessage || t?.('git.project.reauthorizeWriteFailed') || 'Write authorization was not granted. Please select the repository folder again.'
    notify.error(message, 0, {
      label,
      onClick: async () => {
        try {
          const granted = await reauthorizeEdgeDirectoryHandle(repoId, 'readwrite')
          if (!granted) {
            notify.error(failedMsg)
            return
          }
          await onRetry?.()
        } catch (retryErr) {
          logError('git', 'Failed to re-authorize Edge repository directory handle', retryErr)
          notify.error(retryErr instanceof Error ? retryErr.message : failedMsg)
        }
      },
    })
    return
  }
  notify.error(message)
}
