import type { LocalPermissionScope } from '@/lib/git/recovery-types'

export type LaunchShellOptions = {
  silent?: boolean
  extraArgs?: string[]
}

/** 文件管理器 / 壳启动：同一能力，按 OS × lane 换实现 */
export interface HostShellCapability {
  readonly id: 'hostShell'
  reveal(targetPath: string): Promise<void>
  open(targetPath: string): Promise<void>
  openPrivacySettings(scope: LocalPermissionScope): Promise<void>
  launchShell(shellApp: string, contentRoot: string, options?: LaunchShellOptions): Promise<void>
}
