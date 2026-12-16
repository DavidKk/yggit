import path from 'node:path'

import type { LocalPermissionScope } from '@/lib/git/recovery-types'

import { assertPathExists, spawnDetached } from './shared'
import type { HostShellCapability, LaunchShellOptions } from './types'

const OSX_PRIVACY_URI_MAP: Record<LocalPermissionScope, string> = {
  files_and_folders: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
  filesystem: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
}

export class OsxHostShell implements HostShellCapability {
  readonly id = 'hostShell' as const

  reveal(targetPath: string): Promise<void> {
    assertPathExists(targetPath)
    return spawnDetached('open', ['-R', targetPath])
  }

  open(targetPath: string): Promise<void> {
    assertPathExists(targetPath)
    return spawnDetached('open', [targetPath])
  }

  openPrivacySettings(scope: LocalPermissionScope): Promise<void> {
    return spawnDetached('open', [OSX_PRIVACY_URI_MAP[scope] || OSX_PRIVACY_URI_MAP.files_and_folders])
  }

  launchShell(shellApp: string, contentRoot: string, options?: LaunchShellOptions): Promise<void> {
    assertPathExists(shellApp)
    assertPathExists(contentRoot)
    const args = ['-n', shellApp, '--args', path.resolve(contentRoot)]
    if (options?.silent) {
      args.push(
        '--window-hidden',
        '--disable-raf-throttling',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-features=CalculateNativeWinOcclusion'
      )
    }
    if (options?.extraArgs?.length) {
      args.push(...options.extraArgs)
    }
    return spawnDetached('open', args)
  }
}
