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

/**
 * Show a git write error toast and attach a one-click re-authorization action
 * when running in Edge mode and Chrome blocked the operation due to permissions or security policy.
 */
export function notifyGitWriteError({ err, fallbackMessage, repoId, notify, t, reauthorizeLabel, reauthorizeFailedMessage, onRetry }: NotifyGitWriteErrorOptions): void {
  const message = err instanceof Error ? err.message : fallbackMessage
  if (getDriverMode() === 'edge' && repoId && isEdgePermissionError(err)) {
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
