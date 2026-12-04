'use client'

import Link from 'next/link'
import React, { useState } from 'react'
import { LuArrowUpRight, LuMonitor, LuMoon, LuSun } from 'react-icons/lu'

import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { Badge, Select, SwitchToggle } from '@/components/sk'
import { useTheme } from '@/components/theme/ThemeProvider'
import { getDriverMode } from '@/lib/git/driver'
import type { LocalePreference } from '@/lib/i18n'
import type { ThemePreference } from '@/lib/theme'
import { cn } from '@/lib/utils'

import { SettingsSectionCard } from './SettingsSectionCard'
import { StorageSettingsSection } from './StorageSettingsSection'

export function GeneralSettingsSection() {
  const t = useT()
  const { preference: themePref, setTheme } = useTheme()
  const { preference: localePref, setLocale } = useLocale()
  const [branchSpotlightEnabled, setBranchSpotlightEnabled] = useState(true)

  const isEdge = getDriverMode() === 'edge'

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
        <fieldset className="divide-y divide-line/60">
          {/* Row 1: Theme Mode */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 py-3 first:pt-0 items-center">
            <div className="md:col-span-5 min-w-0">
              <span className="text-xs font-semibold text-ink">{t('gitAgent.generalThemeLabel')}</span>
              <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{t('gitAgent.generalThemeDesc')}</p>
            </div>
            <div className="md:col-span-7 min-w-0 max-w-[460px] md:ml-auto w-full">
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
                        selected
                          ? 'border-accent bg-accent/10 text-accent font-semibold shadow-xs'
                          : 'border-line bg-panel text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink'
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Row 2: Locale */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 py-3 items-center">
            <div className="md:col-span-5 min-w-0">
              <label htmlFor="general-locale-select" className="text-xs font-semibold text-ink">
                {t('gitAgent.generalLocaleLabel')}
              </label>
              <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{t('gitAgent.generalLocaleDesc')}</p>
            </div>
            <div className="md:col-span-7 min-w-0 max-w-[460px] md:ml-auto w-full">
              <Select id="general-locale-select" className="w-full" value={localePref} options={localeOptions} onChange={(val) => setLocale(val as LocalePreference)} />
            </div>
          </div>
        </fieldset>
      </SettingsSectionCard>

      {/* Card 2: Git Log & Graph Preferences */}
      <SettingsSectionCard title={t('gitAgent.generalViewTitle')} description={t('gitAgent.generalViewDesc')}>
        <fieldset className="divide-y divide-line/60">
          {/* Row 1: Branch Hover Spotlight */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 py-3 first:pt-0 items-center">
            <div className="md:col-span-5 min-w-0">
              <span className="text-xs font-semibold text-ink">{t('gitAgent.generalSpotlightLabel')}</span>
              <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{t('gitAgent.generalSpotlightDesc')}</p>
            </div>
            <div className="md:col-span-7 min-w-0 max-w-[460px] md:ml-auto w-full flex items-center justify-end">
              <SwitchToggle checked={branchSpotlightEnabled} onCheckedChange={setBranchSpotlightEnabled} size="sm" aria-label={t('gitAgent.generalSpotlightLabel')} />
            </div>
          </div>

          {/* Row 2: Runtime Info */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 py-3 items-center">
            <div className="md:col-span-5 min-w-0">
              <span className="text-xs font-semibold text-ink">{t('gitAgent.generalRuntimeLabel')}</span>
              <p className="text-xs text-ink-soft leading-relaxed mt-0.5">{t('gitAgent.generalRuntimeDesc')}</p>
            </div>
            <div className="md:col-span-7 min-w-0 max-w-[460px] md:ml-auto w-full flex items-center justify-end gap-2">
              <Badge tone={isEdge ? 'accent' : 'ok'}>{isEdge ? t('gitAgent.generalRuntimeEdge') : t('gitAgent.generalRuntimeLocal')}</Badge>
            </div>
          </div>
        </fieldset>
      </SettingsSectionCard>
      <StorageSettingsSection />

      <div className="flex items-center justify-between rounded-xl border border-line/70 bg-panel/60 px-4 py-2.5 text-xs text-ink-soft">
        <span>{t('gitAgent.generalDiagnosticsHint')}</span>
        <Link href="/dev/logs/context" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
          <span>{t('gitAgent.generalDiagnosticsLink')}</span>
          <LuArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  )
}
