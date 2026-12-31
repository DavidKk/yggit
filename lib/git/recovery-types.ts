/**
 * Shared structured recovery error types for LOCAL Git credential auth (Keychain/Askpass),
 * SSH fallback, and OS filesystem/automation permission resolution.
 */

import { SensitiveCommitError, type SensitiveMatchFinding } from '@/lib/workdesk/sensitive-commit-guard'

export type LocalRecoveryErrorCode = 'AUTH_REQUIRED' | 'SSH_AUTH_FAILED' | 'LOCAL_PERMISSION_REQUIRED'

export type LocalRemoteAuthOperation = 'push' | 'pull' | 'fetch' | 'clone' | 'delete_remote_branch' | 'sync_branch'

export interface LocalAuthRequiredDetails {
  kind: 'https_auth' | 'ssh_auth'
  operation: LocalRemoteAuthOperation
  remoteName: string
  remoteUrl: string
  protocol: 'https' | 'http' | 'ssh'
  host: string
  path?: string
  suggestedHttpsUrl?: string
  defaultUsername: string
  useHttpPath: boolean
  /** Populated when `commit({ pushAfter: true })` succeeded locally before `push` failed auth. */
  committedHash?: string
}

export type LocalPermissionScope = 'files_and_folders' | 'automation' | 'filesystem' | 'notifications'

export interface LocalPermissionRequiredDetails {
  kind: 'local_permission'
  permissionScope: LocalPermissionScope
  reason?: 'permission_denied' | 'missing_repo'
  targetPath?: string
  projectId?: string
  projectName?: string
  remoteUrl?: string
  hostProcessHint: string
  canRevealTarget: boolean
  allowManualPathInput?: boolean
}

export type LocalRecoveryDetails = LocalAuthRequiredDetails | LocalPermissionRequiredDetails

/** Client-side Error carrying structured server recovery code + metadata. */
export class LocalActionRecoveryError extends Error {
  readonly code: LocalRecoveryErrorCode
  readonly details: LocalRecoveryDetails

  constructor(code: LocalRecoveryErrorCode, message: string, details: LocalRecoveryDetails) {
    super(message)
    this.name = 'LocalActionRecoveryError'
    this.code = code
    this.details = details
  }
}

export function isLocalRecoveryCode(code: unknown): code is LocalRecoveryErrorCode {
  return code === 'AUTH_REQUIRED' || code === 'SSH_AUTH_FAILED' || code === 'LOCAL_PERMISSION_REQUIRED'
}

export function looksLikeLocalFilesystemPath(candidate: string): boolean {
  const trimmed = candidate.trim()
  return trimmed.startsWith('/') || trimmed.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(trimmed)
}

/**
 * Extract the missing repository target when a local Git read fails with
 * `无法找到指定的 Git 仓库: <path>` or `Repository not found: <path>`.
 */
export function extractMissingLocalRepoPath(errorOrMessage: unknown): string | null {
  const raw =
    errorOrMessage instanceof Error
      ? errorOrMessage.message
      : typeof errorOrMessage === 'string'
        ? errorOrMessage
        : errorOrMessage && typeof errorOrMessage === 'object' && 'message' in errorOrMessage
          ? String((errorOrMessage as { message?: unknown }).message || '')
          : ''
  const match = /(?:无法找到指定的\s*Git\s*仓库|Repository not found)\s*[:：]\s*(.+)$/i.exec(raw.trim())
  const extracted = match?.[1]?.trim() || ''
  return extracted || null
}

/** Build a client error preserving `code` + `details` from an API error payload when present. */
export function buildLocalDriverError(data: unknown, fallbackMessage: string): Error {
  const errObj = data && typeof data === 'object' ? (data as { error?: unknown }).error : undefined
  if (errObj && typeof errObj === 'object') {
    const rec = errObj as { code?: unknown; message?: unknown; details?: unknown }
    const message = typeof rec.message === 'string' && rec.message.trim() ? rec.message.trim() : fallbackMessage
    if (rec.code === 'SENSITIVE_COMMIT_DETECTED' && Array.isArray((rec as { findings?: unknown }).findings)) {
      return new SensitiveCommitError(message, (rec as { findings: SensitiveMatchFinding[] }).findings)
    }
    if (isLocalRecoveryCode(rec.code) && rec.details && typeof rec.details === 'object') {
      return new LocalActionRecoveryError(rec.code, message, rec.details as LocalRecoveryDetails)
    }
    return new Error(message)
  }
  if (typeof errObj === 'string' && errObj.trim()) {
    return new Error(errObj.trim())
  }
  return new Error(fallbackMessage)
}
