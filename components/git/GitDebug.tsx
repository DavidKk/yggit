'use client'

import { useMemo } from 'react'

import { type DebugRegistration, useDebugMenuRegistrations } from '@/components/debug/registry'
import {
  setGitUiDebugHoldExploreLoading,
  setGitUiDebugHoldGapLoading,
  setGitUiDebugPreviewFolderGuide,
  setGitUiDebugPreviewGapStrip,
  useGitUiDebugHoldExploreLoading,
  useGitUiDebugHoldGapLoading,
  useGitUiDebugPreviewFolderGuide,
  useGitUiDebugPreviewGapStrip,
} from '@/components/git/git-ui-debug'
import { GitRecoveryDebug } from '@/components/git/GitRecoveryDebug'
import { useT } from '@/components/i18n/LocaleProvider'
import { openEdgeHandleReauthModal } from '@/lib/git/edge-permission-ui'

/** Dev-only: debug menu toggles for explore loading, segmented gap rows, and folder-picker onboarding guides. */
export function GitDebug() {
  const t = useT()
  const holdExplore = useGitUiDebugHoldExploreLoading()
  const previewGap = useGitUiDebugPreviewGapStrip()
  const holdGapLoading = useGitUiDebugHoldGapLoading()
  const folderGuidePreview = useGitUiDebugPreviewFolderGuide()

  const registrations = useMemo<DebugRegistration[]>(
    () => [
      {
        id: 'git:ui',
        order: 10,
        module: 'Git',
        scope: ['/git'],
        title: t('debug.gitTitle'),
        actions: [
          {
            id: 'explore-loading',
            label: t('debug.gitExploreLoading'),
            active: holdExplore,
            run: () => setGitUiDebugHoldExploreLoading(!holdExplore),
          },
          {
            id: 'gap-preview',
            label: t('debug.gitGapPreview'),
            active: previewGap,
            run: () => setGitUiDebugPreviewGapStrip(!previewGap),
          },
          {
            id: 'gap-loading',
            label: t('debug.gitGapLoading'),
            active: holdGapLoading,
            run: () => setGitUiDebugHoldGapLoading(!holdGapLoading),
          },
        ],
      },
      {
        id: 'git:guide',
        order: 25,
        module: 'Git',
        scope: ['/git'],
        title: t('debug.gitGuideTitle') || 'Onboarding Guide Debug',
        actions: [
          {
            id: 'guide-empty',
            label: t('debug.gitGuideEmptyPreview') || 'Preview Empty Folder Guide',
            active: folderGuidePreview === 'empty',
            closeOnRun: true,
            run: () => setGitUiDebugPreviewFolderGuide(folderGuidePreview === 'empty' ? 'off' : 'empty'),
          },
          {
            id: 'guide-shared-link',
            label: t('debug.gitGuideSharedLinkPreview') || 'Preview Shared Link Guide',
            active: folderGuidePreview === 'shared_link',
            closeOnRun: true,
            run: () => setGitUiDebugPreviewFolderGuide(folderGuidePreview === 'shared_link' ? 'off' : 'shared_link'),
          },
          {
            id: 'guide-reauth-page',
            label: t('debug.gitGuideReauthPagePreview') || 'Preview Reauth Page Guide',
            active: folderGuidePreview === 'reauth',
            closeOnRun: true,
            run: () => setGitUiDebugPreviewFolderGuide(folderGuidePreview === 'reauth' ? 'off' : 'reauth'),
          },
          {
            id: 'guide-reauth-modal',
            label: t('debug.gitGuideReauthModalPreview') || 'Preview Reauth Modal Guide',
            closeOnRun: true,
            run: () => {
              openEdgeHandleReauthModal({
                repoId: 'debug-guide-repo',
                repoName: 'admin',
                mode: 'readwrite',
                reason: 'Debug preview: shared link folder access expired or not found.',
              })
            },
          },
        ],
      },
    ],
    [holdExplore, previewGap, holdGapLoading, folderGuidePreview, t]
  )

  useDebugMenuRegistrations(registrations)
  return null
}

/** Combined dev-only debug registrations scoped to Git log pages. */
export function GitLogDevDebug() {
  return (
    <>
      <GitDebug />
      <GitRecoveryDebug />
    </>
  )
}
