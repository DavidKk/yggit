import type { LocalePreference } from '@/lib/i18n/locales'
import type { ThemePreference } from '@/lib/theme'

import { isTeamWorkspaceScopeActive, readScopedUserConfig, writeScopedUserConfig } from './scoped-user-config'

export interface TeamGeneralPrefsPayload {
  themePreference?: ThemePreference
  localePreference?: LocalePreference
  branchSpotlightEnabled?: boolean
}

const PERSONAL_SPOTLIGHT_KEY = 'yggit.git.branchSpotlight.v1'

export function readScopedBranchSpotlight(): boolean {
  if (isTeamWorkspaceScopeActive()) {
    const scoped = readScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs')
    return typeof scoped?.branchSpotlightEnabled === 'boolean' ? scoped.branchSpotlightEnabled : true
  }
  if (typeof window === 'undefined') return true
  try {
    const raw = window.localStorage.getItem(PERSONAL_SPOTLIGHT_KEY)
    if (raw === '0' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
  } catch {
    // Ignore storage read error
  }
  return true
}

export function writeScopedBranchSpotlight(enabled: boolean): void {
  if (isTeamWorkspaceScopeActive()) {
    const current = readScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs') ?? {}
    void writeScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs', {
      ...current,
      branchSpotlightEnabled: enabled,
    })
    return
  }
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PERSONAL_SPOTLIGHT_KEY, enabled ? '1' : '0')
  } catch {
    // Ignore storage write error
  }
}

export function readScopedGeneralTheme(): ThemePreference | null {
  if (!isTeamWorkspaceScopeActive()) return null
  const scoped = readScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs')
  return scoped?.themePreference ?? null
}

export function writeScopedGeneralTheme(themePreference: ThemePreference): void {
  if (!isTeamWorkspaceScopeActive()) return
  const current = readScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs') ?? {}
  if (current.themePreference === themePreference) return
  void writeScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs', {
    ...current,
    themePreference,
  })
}

export function readScopedGeneralLocale(): LocalePreference | null {
  if (!isTeamWorkspaceScopeActive()) return null
  const scoped = readScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs')
  return scoped?.localePreference ?? null
}

export function writeScopedGeneralLocale(localePreference: LocalePreference): void {
  if (!isTeamWorkspaceScopeActive()) return
  const current = readScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs') ?? {}
  if (current.localePreference === localePreference) return
  void writeScopedUserConfig<TeamGeneralPrefsPayload>('general_prefs', {
    ...current,
    localePreference,
  })
}
