'use client'

import Link from 'next/link'
import React, { useEffect, useState } from 'react'
import { LuArrowUpRight, LuMonitor, LuMoon, LuSun } from 'react-icons/lu'

import { GitModeSwitcher } from '@/components/git/GitModeSwitcher'
import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { Badge, FormField, FormSection, Select, SwitchToggle } from '@/components/sk'
import { useTheme } from '@/components/theme/ThemeProvider'
import { useGitDriver } from '@/lib/git/driver'
import type { LocalePreference } from '@/lib/i18n'
import { readScopedBranchSpotlight, writeScopedBranchSpotlight } from '@/lib/team/general-prefs'
import { subscribeScopedUserConfig } from '@/lib/team/scoped-user-config'
import type { ThemePreference } from '@/lib/theme'
import { cn } from '@/lib/utils'

import { AppUpdateSettingsCard } from './AppUpdateSettingsCard'
import { NotificationSettingsCard } from './NotificationSettingsCard'
import { SettingsSectionCard } from './SettingsSectionCard'

export function GeneralSettingsSection() {
  const t = useT()
  const { preference: themePref, setTheme } = useTheme()
  const { preference: localePref, setLocale } = useLocale()
  const [branchSpotlightEnabled, setBranchSpotlightEnabled] = useState(true)

  useEffect(() => {
    setBranchSpotlightEnabled(readScopedBranchSpotlight())
    return subscribeScopedUserConfig(() => {
      setBranchSpotlightEnabled(readScopedBranchSpotlight())
    }, ['general_prefs'])
  }, [])

  const handleToggleBranchSpotlight = (checked: boolean) => {
    setBranchSpotlightEnabled(checked)
    writeScopedBranchSpotlight(checked)
  }

  const { isEdge } = useGitDriver()

  const themeOptions: Array<{ value: ThemePreference; label: string; icon: typeof LuMonitor }> = [
    { value: 'auto', label: t('theme.auto'), icon: LuMonitor },
    { value: 'light', label: t('theme.light'), icon: LuSun },
    { value: 'dark', label: t('theme.dark'), icon: LuMoon },
  ]

  const localeOptions: Array<{ value: LocalePreference; label: string }> = [
    { value: 'auto', label: t('gitAgent.generalLocaleAuto') },
    { value: 'zh', label: '简体中文' },
    { value: 'en', label: 'English' },
    { value: 'cht', label: '繁體中文' },
    { value: 'ja', label: '日本語' },
    { value: 'ko', label: '한국어' },
    { value: 'fr', label: 'Français' },
    { value: 'de', label: 'Deutsch' },
    { value: 'es', label: 'Español' },
  ]

  return (
    <div className="flex flex-col gap-3">
      {/* Card 1: Appearance & Locale */}
      <SettingsSectionCard title={t('gitAgent.generalAppearanceTitle')} description={t('gitAgent.generalAppearanceDesc')}>
        <FormSection divided>
          {/* Row 1: Theme Mode */}
          <FormField layout="horizontal" controlWidth="wide" label={t('gitAgent.generalThemeLabel')} description={t('gitAgent.generalThemeDesc')}>
            <div className="grid grid-cols-3 gap-2">
              {themeOptions.map((opt) => {
                const selected = themePref === opt.value
                const Icon = opt.icon
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTheme(opt.value)}
                    className={cn(
                      'flex items-center justify-center gap-1.5 rounded-md border py-2 px-2.5 text-xs font-medium transition-all cursor-pointer select-none',
                      selected ? 'border-accent bg-accent/10 text-accent font-semibold shadow-xs' : 'border-line bg-panel text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink'
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{opt.label}</span>
                  </button>
                )
              })}
            </div>
          </FormField>

          {/* Row 2: Locale */}
          <FormField layout="horizontal" controlWidth="wide" htmlFor="general-locale-select" label={t('gitAgent.generalLocaleLabel')} description={t('gitAgent.generalLocaleDesc')}>
            <Select id="general-locale-select" className="w-full" value={localePref} options={localeOptions} onChange={(val) => setLocale(val as LocalePreference)} />
          </FormField>
        </FormSection>
      </SettingsSectionCard>

      {/* Card 2: Git Log & Graph Preferences */}
      <SettingsSectionCard title={t('gitAgent.generalViewTitle')} description={t('gitAgent.generalViewDesc')}>
        <FormSection divided>
          {/* Row 1: Branch Hover Spotlight */}
          <FormField layout="horizontal" controlWidth="wide" controlAlign="end" label={t('gitAgent.generalSpotlightLabel')} description={t('gitAgent.generalSpotlightDesc')}>
            <SwitchToggle checked={branchSpotlightEnabled} onCheckedChange={handleToggleBranchSpotlight} size="sm" aria-label={t('gitAgent.generalSpotlightLabel')} />
          </FormField>

          {/* Row 2: Runtime Info */}
          <FormField layout="horizontal" controlWidth="wide" controlAlign="end" label={t('gitAgent.generalRuntimeLabel')} description={t('gitAgent.generalRuntimeDesc')}>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Badge tone={isEdge ? 'accent' : 'ok'}>{isEdge ? t('gitAgent.generalRuntimeEdge') : t('gitAgent.generalRuntimeLocal')}</Badge>
              <GitModeSwitcher />
            </div>
          </FormField>
        </FormSection>
      </SettingsSectionCard>

      <AppUpdateSettingsCard />
      <NotificationSettingsCard />

      <div className="flex items-center justify-between rounded-xl border border-line/70 bg-panel/60 px-4 py-2.5 text-xs text-ink-soft">
        <span>{t('gitAgent.generalDiagnosticsHint')}</span>
        <Link href="/dev/agent-logs" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
          <span>{t('gitAgent.generalDiagnosticsLink')}</span>
          <LuArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  )
}
