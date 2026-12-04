'use client'

import { usePathname } from 'next/navigation'
import React, { useState } from 'react'
import { LuMoon, LuSun } from 'react-icons/lu'

import { DevSideNav } from '@/components/dev/DevSideNav'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Tooltip } from '@/components/sk'
import { cn } from '@/lib/utils'

import { StudioAssetsSection } from './StudioAssetsSection'
import { StudioProvider, useStudio } from './StudioContext'
import { StudioEditorSection } from './StudioEditorSection'

export type StudioTabKey = 'editor' | 'assets'

export function StudioShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const activeSection = pathname === '/dev/assets' ? 'assets' : 'studio'

  return (
    <StudioProvider>
      <div className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-paper text-ink">
        <DevSideNav activeSection={activeSection} />

        {/* Main Content Area */}
        <main className="custom-scrollbar flex min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink">{children}</main>
      </div>
    </StudioProvider>
  )
}

export function StudioEditorView() {
  const { wind, setWind, lighting, setLighting, timePresetId, handleSelectTimePreset, seasonId, setSeasonId } = useStudio()
  return (
    <StudioEditorSection
      wind={wind}
      onChangeWind={setWind}
      lighting={lighting}
      onChangeLighting={setLighting}
      timePresetId={timePresetId}
      onSelectTimePreset={handleSelectTimePreset}
      seasonId={seasonId}
      onChangeSeason={setSeasonId}
    />
  )
}

export function StudioAssetsView() {
  const t = useT()
  const [isDay, setIsDay] = useState(true)

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink">
      <header className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-line/60 bg-panel/90 px-4">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-xs font-bold tracking-tight text-ink truncate">{t('landing.studio.assetsTitle')}</h1>
          <Badge tone="accent" size="mini">
            DEV ONLY
          </Badge>
        </div>

        {/* Centered Day / Night Switcher */}
        <div className="flex items-center justify-center gap-1">
          <Tooltip content={t('landing.studio.dayMaster')} placement="bottom">
            <button
              type="button"
              onClick={() => setIsDay(true)}
              aria-label={t('landing.studio.dayMaster')}
              aria-pressed={isDay}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-all cursor-pointer',
                isDay ? 'bg-accent/15 text-accent shadow-xs ring-1 ring-accent/30' : 'text-ink-soft hover:bg-hover hover:text-ink'
              )}
            >
              <LuSun className="size-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content={t('landing.studio.nightMaster')} placement="bottom">
            <button
              type="button"
              onClick={() => setIsDay(false)}
              aria-label={t('landing.studio.nightMaster')}
              aria-pressed={!isDay}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-all cursor-pointer',
                !isDay ? 'bg-accent/15 text-accent shadow-xs ring-1 ring-accent/30' : 'text-ink-soft hover:bg-hover hover:text-ink'
              )}
            >
              <LuMoon className="size-3.5" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </header>
      <StudioAssetsSection isDay={isDay} />
    </div>
  )
}

export function HomepageDevStudio() {
  return (
    <StudioShell>
      <StudioEditorView />
    </StudioShell>
  )
}
