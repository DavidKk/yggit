import type { LocalPermissionRequiredDetails, LocalPermissionScope, LocalRecoveryDetails, LocalRecoveryErrorCode } from '@/lib/git/recovery-types'

/**
 * Controlled HTTP-friendly error thrown by LOCAL backend routes when user action
 * (Keychain auth, SSH switch, or OS/Finder permission grant) can recover the operation.
 */
export class LocalRecoveryHttpError extends Error {
  readonly status: number
  readonly code: LocalRecoveryErrorCode
  readonly details: LocalRecoveryDetails

  constructor(status: number, code: LocalRecoveryErrorCode, message: string, details: LocalRecoveryDetails) {
    super(message)
    this.name = 'LocalRecoveryHttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/** Identify the host application/terminal name shown in OS privacy grant guidance. */
export function detectLocalHostProcessHint(): string {
  if (process.env.YGGIT_SERVICE === 'app' || Boolean(process.versions && 'electron' in process.versions)) {
    return 'Yggit'
  }
  const termProgram = String(process.env.TERM_PROGRAM || '').toLowerCase()
  if (termProgram.includes('iterm')) return 'iTerm2'
  if (termProgram.includes('apple_terminal')) return 'Terminal'
  if (termProgram.includes('vscode')) return 'Visual Studio Code'
  if (termProgram.includes('ghostty')) return 'Ghostty'
  if (termProgram.includes('warp')) return 'Warp'
  return 'Node / Terminal'
}

export function isAutomationDeniedMessage(text: string): boolean {
  const lower = text.toLowerCase()
  return (
    lower.includes('-1743') ||
    lower.includes('not authorized to send apple events') ||
    lower.includes('not authorised to send apple events') ||
    lower.includes('application isn’t running') ||
    lower.includes('apple events')
  )
}

export function detectLocalPermissionScope(error: unknown, defaultScope: LocalPermissionScope = 'files_and_folders'): LocalPermissionScope | null {
  if (!error) return null
  const errObj = error as { code?: unknown; stderr?: unknown; stdout?: unknown; message?: unknown }
  const text = [errObj.message, errObj.stderr, errObj.stdout].filter((part) => typeof part === 'string').join('\n')
  const lower = text.toLowerCase()

  if (isAutomationDeniedMessage(text)) {
    return 'automation'
  }
  if (errObj.code === 'EPERM' || errObj.code === 'EACCES') {
    return defaultScope
  }
  if (
    lower.includes('operation not permitted') ||
    lower.includes('permission denied') ||
    lower.includes('access is denied') ||
    lower.includes('eacces') ||
    lower.includes('eperm')
  ) {
    return defaultScope
  }
  return null
}

/** Inspect an exception from local FS/picker/Git work and throw `LocalRecoveryHttpError` when recoverable via OS permissions. */
export function buildLocalPermissionDetails(params: {
  scope: LocalPermissionScope
  targetPath?: string
  allowManualPathInput?: boolean
  canRevealTarget?: boolean
}): LocalPermissionRequiredDetails {
  return {
    kind: 'local_permission',
    permissionScope: params.scope,
    targetPath: params.targetPath,
    hostProcessHint: detectLocalHostProcessHint(),
    canRevealTarget: params.canRevealTarget ?? Boolean(params.targetPath && params.scope !== 'automation'),
    allowManualPathInput: params.allowManualPathInput,
  }
}

export function throwIfLocalPermissionError(error: unknown, options: { targetPath?: string; defaultScope?: LocalPermissionScope; allowManualPathInput?: boolean } = {}): void {
  if (error instanceof LocalRecoveryHttpError) throw error
  const scope = detectLocalPermissionScope(error, options.defaultScope ?? 'files_and_folders')
  if (!scope) return

  const rawMessage = error instanceof Error ? error.message : String(error || 'Permission denied')
  throw new LocalRecoveryHttpError(403, 'LOCAL_PERMISSION_REQUIRED', rawMessage, {
    ...buildLocalPermissionDetails({
      scope,
      targetPath: options.targetPath,
      allowManualPathInput: options.allowManualPathInput,
    }),
  })
}
