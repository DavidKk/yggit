'use client'

import { useMemo } from 'react'
import { LuFileCode, LuGitMerge, LuGitPullRequest } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SegmentedNav } from '@/components/sk'

interface Props {
  activeTab: 'mr' | 'content'
  hasConflicts?: boolean
  onSelectMr: () => void
  onSelectContent: () => void
  className?: string
}

/**
 * Shared two-tab view switcher separating MR overview from file/conflict content
 * across both `MrDetailView` and `GitFileDiffHeader`.
 */
export function MrViewTabs({ activeTab, hasConflicts = false, onSelectMr, onSelectContent, className }: Props) {
  const t = useT()
  const items = useMemo(
    () => [
      { id: 'mr' as const, label: t('git.mr.detailTabLabel'), icon: <LuGitPullRequest />, panelId: 'git-mr-view' },
      {
        id: 'content' as const,
        label: hasConflicts ? t('git.mr.mergeableConflicting') : t('git.panel.files'),
        icon: hasConflicts ? <LuGitMerge /> : <LuFileCode />,
      },
    ],
    [t, hasConflicts]
  )

  return (
    <SegmentedNav
      aria-label={t('git.mr.detailTabLabel')}
      size="mini"
      className={className}
      value={activeTab}
      onChange={(next) => {
        if (next === 'mr') onSelectMr()
        else onSelectContent()
      }}
      items={items}
    />
  )
}
