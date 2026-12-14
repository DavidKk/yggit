'use client'

import React from 'react'

/**
 * Lightweight placeholder displayed while a lazy-loaded settings section or detail editor chunk is loading.
 */
export function SettingsSectionSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="rounded-xl border border-line bg-panel p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="h-4 w-40 rounded bg-panel-2 animate-pulse" />
            <div className="h-3 w-72 max-w-full rounded bg-panel-2 animate-pulse" />
          </div>
          <div className="h-8 w-24 shrink-0 rounded bg-panel-2 animate-pulse" />
        </div>
        <div className="space-y-2.5 pt-2">
          <div className="h-14 w-full rounded bg-panel-2 animate-pulse" />
          <div className="h-14 w-full rounded bg-panel-2 animate-pulse" />
        </div>
      </div>
      <div className="rounded-xl border border-line bg-panel p-5 space-y-3">
        <div className="h-4 w-36 rounded bg-panel-2 animate-pulse" />
        <div className="h-24 w-full rounded bg-panel-2 animate-pulse" />
      </div>
    </div>
  )
}
