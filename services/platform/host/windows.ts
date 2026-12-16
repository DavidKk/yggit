import path from 'node:path'

import type { LocalPermissionScope } from '@/lib/git/recovery-types'

import { assertPathExists, spawnDetached } from './shared'
import type { HostShellCapability, LaunchShellOptions } from './types'

export class WindowsHostShell implements HostShellCapability {
  readonly id = 'hostShell' as const

  reveal(targetPath: string): Promise<void> {
    assertPathExists(targetPath)
    return spawnDetached('explorer.exe', [`/select,${path.resolve(targetPath)}`])
  }

  open(targetPath: string): Promise<void> {
    assertPathExists(targetPath)
    const p = path.resolve(targetPath)
    if (p.toLowerCase().endsWith('.exe')) {
      return spawnDetached(p, [], { cwd: path.dirname(p) })
    }
    return spawnDetached('explorer.exe', [p])
  }

  openPrivacySettings(scope: LocalPermissionScope): Promise<void> {
    const uri = scope === 'notifications' ? 'ms-settings:notifications' : scope === 'automation' ? 'ms-settings:privacy' : 'ms-settings:privacy-broadfilesystemaccess'
    return spawnDetached('explorer.exe', [uri])
  }

  launchShell(shellApp: string, contentRoot: string, _options?: LaunchShellOptions): Promise<void> {
    assertPathExists(shellApp)
    assertPathExists(contentRoot)
    return spawnDetached(shellApp, [path.resolve(contentRoot)], { cwd: path.dirname(shellApp) })
  }
}
