'use client'

import { useMemo } from 'react'
import { LuGitBranch, LuGitCommitHorizontal, LuGitMerge, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SegmentedNav } from '@/components/sk'
import type { MergeComparisonPerspective } from '@/lib/git/platform-mr-types'

interface Props {
  visible: boolean
  value: MergeComparisonPerspective
  onChange: (next: MergeComparisonPerspective) => void
  loading?: boolean
}

/**
 * Compact header ICON + tooltip SegmentedNav switcher for 4-perspective merge comparison
 * (`merge-result`, `source-intent`, `target-concurrent`, `remerge-3way`).
 */
export function MergePerspectiveBar({ visible, value, onChange, loading = false }: Props) {
  const t = useT()
  const items = useMemo(
    () => [
      { id: 'merge-result' as const, label: t('git.mr.perspectiveMergeResult'), icon: <LuGitMerge /> },
      { id: 'source-intent' as const, label: t('git.mr.perspectiveSourceIntent'), icon: <LuGitBranch /> },
      { id: 'target-concurrent' as const, label: t('git.mr.perspectiveTargetConcurrent'), icon: <LuGitCommitHorizontal /> },
      { id: 'remerge-3way' as const, label: t('git.mr.perspectiveConflict3Way'), icon: <LuTriangleAlert /> },
    ],
    [t]
  )
  if (!visible) return null

  return (
    <SegmentedNav
      aria-label={t('git.mr.perspectiveLabel')}
      size="mini"
      value={value}
      onChange={(next) => {
        if (!loading) onChange(next as MergeComparisonPerspective)
      }}
      items={items}
    />
  )
}
