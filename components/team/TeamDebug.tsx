'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useMemo } from 'react'

import { type DebugRegistration, useDebugMenuRegistration } from '@/components/debug/registry'
import { useT } from '@/components/i18n/LocaleProvider'
import { setTeamDebugOverride, useTeamDebugOverride } from '@/lib/team/team-debug'

/**
 * Dev-only: registers Initialization Mode & Non-Admin / Team Server visual state overrides in the global DebugMenu floating ball
 * so developers can inspect Day-0 Setup / Login / Non-Admin Member / Personal UI without wiping databases.
 */
export function TeamDebug() {
  const t = useT()
  const router = useRouter()
  const pathname = usePathname() || ''
  const mode = useTeamDebugOverride()
  const onSetupPage = pathname === '/setup'

  const registration = useMemo<DebugRegistration>(
    () => ({
      id: 'team:setup-modes',
      order: 65,
      module: 'Team',
      scope: ['/settings/team', '/setup', '/login'],
      title: t('gitAgent.debugTeamSectionTitle') || 'Team & Role Views',
      actions: [
        {
          id: 'team-member-locked',
          label: t('gitAgent.debugTeamMemberLocked') || 'Non-Admin View (Locked Member)',
          active: mode === 'member',
          run: () => setTeamDebugOverride(mode === 'member' ? 'real' : 'member'),
        },
        {
          id: 'team-member-unlocked',
          label: t('gitAgent.debugTeamMemberUnlocked') || 'Non-Admin View (Unlocked Member)',
          active: mode === 'member-open',
          run: () => setTeamDebugOverride(mode === 'member-open' ? 'real' : 'member-open'),
        },
        {
          id: 'team-personal-mode',
          label: t('gitAgent.debugTeamPersonalMode') || 'Non-Admin View (Personal Mode)',
          active: mode === 'personal',
          run: () => setTeamDebugOverride(mode === 'personal' ? 'real' : 'personal'),
        },
        {
          id: 'team-needs-setup',
          label: t('gitAgent.debugTeamNeedsSetup') || 'Mock Team Initialization Mode',
          active: mode === 'needs-setup',
          run: () => {
            const next = mode === 'needs-setup' ? 'real' : 'needs-setup'
            setTeamDebugOverride(next)
            if (next === 'needs-setup' && !pathname.endsWith('/settings/team')) {
              router.push('/local/settings/team')
            }
          },
        },
        {
          id: 'team-login-mode',
          label: t('gitAgent.debugTeamLoginMode') || 'Mock Team Unbound Login Mode',
          active: mode === 'login',
          run: () => {
            const next = mode === 'login' ? 'real' : 'login'
            setTeamDebugOverride(next)
            if (next === 'login' && !pathname.endsWith('/settings/team')) {
              router.push('/local/settings/team')
            }
          },
        },
        {
          id: 'standalone-setup-page',
          label: t('gitAgent.debugStandaloneSetupPage') || 'Preview Standalone /setup Page',
          active: onSetupPage,
          closeOnRun: true,
          run: () => {
            if (onSetupPage) {
              router.push('/local/settings/team')
            } else {
              router.push('/setup?debug=1&next=%2Flocal%2Fsettings%2Fteam')
            }
          },
        },
      ],
    }),
    [mode, onSetupPage, pathname, router, t]
  )

  useDebugMenuRegistration(registration)
  return null
}
