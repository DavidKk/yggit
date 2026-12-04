'use client'

import { usePathname } from 'next/navigation'
import React from 'react'
import { LuCpu, LuLayers, LuScrollText, LuSlidersHorizontal, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavGroup } from '@/components/layout/SecondarySideNav'
import { stripLocalPrefix } from '@/lib/git/route-mode'

export type DevSectionKey = 'logs' | 'agent-logs' | 'embedding' | 'studio' | 'assets'

function inferDevSection(pathname?: string | null): DevSectionKey {
  const path = stripLocalPrefix(pathname || '')
  if (path.startsWith('/dev/agent-logs')) return 'agent-logs'
  if (path.startsWith('/dev/logs')) return 'logs'
  if (path.startsWith('/dev/embedding')) return 'embedding'
  if (path.startsWith('/dev/assets')) return 'assets'
  if (path.startsWith('/dev/studio')) return 'studio'
  return 'logs'
}

export function DevSideNav({ activeSection }: { activeSection?: DevSectionKey }) {
  const t = useT()
  const pathname = usePathname()
  const resolvedSection = activeSection ?? inferDevSection(pathname)

  const groups: SecondarySideNavGroup<DevSectionKey>[] = [
    {
      id: 'logs',
      items: [
        {
          id: 'logs',
          label: t('gitAgent.devLogsTabLogs') || 'Logs',
          href: '/dev/logs',
          icon: <LuScrollText className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'agent-logs',
          label: t('gitAgent.devLogsTabAgent') || 'Agent Logs',
          href: '/dev/agent-logs',
          icon: <LuCpu className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
    {
      id: 'ai',
      items: [
        {
          id: 'embedding',
          label: t('gitAgent.devEmbeddingTab') || 'Embedding Lab',
          href: '/dev/embedding',
          icon: <LuSparkles className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
    {
      id: 'studio',
      items: [
        {
          id: 'studio',
          label: t('landing.studio.navEditor'),
          href: '/dev/studio',
          icon: <LuSlidersHorizontal className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'assets',
          label: t('landing.studio.navAssets'),
          href: '/dev/assets',
          icon: <LuLayers className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
  ]

  return <SecondarySideNav ariaLabel="Developer Navigation" groups={groups} activeId={resolvedSection} />
}
