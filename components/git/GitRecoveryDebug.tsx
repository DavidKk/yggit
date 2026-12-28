'use client'

import { useMemo, useSyncExternalStore } from 'react'

import { type DebugRegistration, useDebugMenuRegistration } from '@/components/debug/registry'
import { useT } from '@/components/i18n/LocaleProvider'
import { getYggitDesktopBridge } from '@/lib/desktop-bridge'
import { getDriverMode } from '@/lib/git/driver'
import { requestEdgeGitAuth } from '@/lib/git/edge-auth'
import { openEdgeHandleReauthModal } from '@/lib/git/edge-permission-ui'
import { setGitRecoveryFaultMode, useGitRecoveryFaultMode } from '@/lib/git/git-recovery-debug'
import { openWorkspaceProjectMenu, requestLocalPermissionResolution } from '@/lib/git/local-action-recovery'

const noopSubscribe = () => () => {}

/** Dev-only: registers modal previews, fault injection toggles, and runtime driver/bridge diagnostics in DebugMenu. */
export function GitRecoveryDebug() {
  const t = useT()
  const faultMode = useGitRecoveryFaultMode()
  const isClient = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  )

  const envSnapshot = useMemo(() => {
    if (!isClient) {
      return { mode: 'local', hasBridge: false, picker: '/api/pick' }
    }
    const mode = getDriverMode()
    const bridge = getYggitDesktopBridge()
    const hasPickerBridge = Boolean(bridge?.pickDirectory)
    const picker = mode === 'edge' ? 'showDirectoryPicker' : hasPickerBridge ? 'Electron dialog' : '/api/pick'
    return { mode, hasBridge: Boolean(bridge), picker }
  }, [isClient])

  const registration = useMemo<DebugRegistration>(
    () => ({
      id: 'git:recovery',
      order: 20,
      module: 'Git',
      scope: ['/git'],
      title: t('debug.gitRecoveryTitle') || 'Git Auth & Permission Debug',
      actions: [
        {
          id: 'preview-local-https-auth',
          label: t('debug.gitMockLocalHttpsAuth') || 'Preview Local Keychain Auth',
          closeOnRun: true,
          run: () => {
            void requestEdgeGitAuth({
              id: `debug-local-https-${Date.now()}`,
              mode: 'local',
              protocol: 'https',
              operation: 'push',
              remoteName: 'origin',
              remoteUrl: 'https://github.com/octocat/hello-world.git',
              origin: 'https://github.com',
              host: 'github.com',
              path: 'octocat/hello-world.git',
              defaultUsername: 'x-access-token',
              isRetry: false,
              reason: 'Debug simulation: remote HTTPS authentication required (401).',
            })
          },
        },
        {
          id: 'preview-local-ssh-auth',
          label: t('debug.gitMockLocalSshAuth') || 'Preview Local SSH Fallback',
          closeOnRun: true,
          run: () => {
            void requestEdgeGitAuth({
              id: `debug-local-ssh-${Date.now()}`,
              mode: 'local',
              protocol: 'ssh',
              localSshFallback: true,
              operation: 'push',
              remoteName: 'origin',
              remoteUrl: 'git@github.com:octocat/hello-world.git',
              suggestedHttpsUrl: 'https://github.com/octocat/hello-world.git',
              origin: 'https://github.com',
              host: 'github.com',
              defaultUsername: 'git',
              isRetry: false,
              reason: 'Debug simulation: Permission denied (publickey).',
            })
          },
        },
        {
          id: 'preview-local-perm',
          label: t('debug.gitMockLocalPerm') || 'Preview Local OS Permission',
          closeOnRun: true,
          run: () => {
            void requestLocalPermissionResolution(
              {
                kind: 'local_permission',
                permissionScope: 'automation',
                hostProcessHint: 'Node.js / Electron',
                targetPath: '/Users/demo/repo',
                canRevealTarget: true,
                allowManualPathInput: true,
              },
              'Debug simulation: macOS Automation (-1743) permission required when opening Finder.'
            ).then((res) => {
              if (res.action === 'switch_project') {
                openWorkspaceProjectMenu()
              }
            })
          },
        },
        {
          id: 'preview-edge-handle',
          label: t('debug.gitMockEdgeHandle') || 'Preview Edge Handle Reauth',
          closeOnRun: true,
          run: () => {
            openEdgeHandleReauthModal({
              repoId: 'debug-demo-repo',
              repoName: 'demo-repo',
              mode: 'readwrite',
              reason: 'Debug simulation: RESOURCE_UNRESOLVED — Edge directory handle expired or not found.',
            })
          },
        },
        {
          id: 'inject-local-auth',
          label: t('debug.gitInjectLocalAuth') || 'Fail Next Op with Auth Error',
          active: faultMode === 'local_https_auth',
          run: () => setGitRecoveryFaultMode(faultMode === 'local_https_auth' ? 'off' : 'local_https_auth'),
        },
        {
          id: 'inject-local-perm',
          label: t('debug.gitInjectLocalPerm') || 'Fail Next Op with OS EPERM',
          active: faultMode === 'local_perm_automation',
          run: () => setGitRecoveryFaultMode(faultMode === 'local_perm_automation' ? 'off' : 'local_perm_automation'),
        },
      ],
      custom: (
        <div className="mt-1 flex flex-col gap-0.5 rounded-[0.2rem] bg-panel-2 px-2 py-1.5 font-mono text-[10px] leading-tight text-ink-soft">
          <div className="flex items-center justify-between gap-2">
            <span>{t('debug.gitEnvMode') || 'Driver'}</span>
            <span className="font-semibold text-ink uppercase">{envSnapshot.mode}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{t('debug.gitEnvBridge') || 'Bridge'}</span>
            <span className="text-ink">{envSnapshot.hasBridge ? 'Electron IPC' : 'Web'}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{t('debug.gitEnvPicker') || 'Picker'}</span>
            <span className="text-ink">{envSnapshot.picker}</span>
          </div>
        </div>
      ),
    }),
    [envSnapshot, faultMode, t]
  )

  useDebugMenuRegistration(registration)
  return null
}
