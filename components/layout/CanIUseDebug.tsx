'use client'

import { useMemo } from 'react'

import { type DebugRegistration, useDebugMenuRegistration } from '@/components/debug/registry'
import { useT } from '@/components/i18n/LocaleProvider'
import { setCanIUseDebugMode, useCanIUseDebugMode } from '@/lib/browser/capabilities'

/** Dev-only: registers browser capability override toggles in the global DebugMenu floating ball. */
export function CanIUseDebug() {
  const t = useT()
  const mode = useCanIUseDebugMode()

  const registration = useMemo<DebugRegistration>(
    () => ({
      id: 'caniuse:capabilities',
      order: 80,
      module: 'Edge',
      title: t('debug.caniuseTitle') || 'CanIUse',
      actions: [
        {
          id: 'observer-unsupported',
          label: t('debug.caniuseObserverUnsupported') || 'Mock Watcher Unsupported',
          active: mode === 'observer-unsupported',
          run: () => setCanIUseDebugMode(mode === 'observer-unsupported' ? 'real' : 'observer-unsupported'),
        },
        {
          id: 'browser-unsupported',
          label: t('debug.caniuseBrowserUnsupported') || 'Mock Legacy Browser',
          active: mode === 'browser-unsupported',
          run: () => setCanIUseDebugMode(mode === 'browser-unsupported' ? 'real' : 'browser-unsupported'),
        },
        {
          id: 'insecure-http',
          label: t('debug.caniuseInsecureHttp') || 'Mock Insecure HTTP',
          active: mode === 'insecure-http',
          run: () => setCanIUseDebugMode(mode === 'insecure-http' ? 'real' : 'insecure-http'),
        },
      ],
    }),
    [mode, t]
  )

  useDebugMenuRegistration(registration)
  return null
}
