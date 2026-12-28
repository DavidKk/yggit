'use client'

import { useSyncExternalStore } from 'react'

import type { DebugApprovalPreviewKind } from './agent/debug-approval-previews'
import type { SharedLinkTargetInfo } from './EdgeFolderPickerDemo'

export type FolderGuidePreviewMode = 'off' | 'empty' | 'shared_link' | 'reauth'

/** Sample shared commit target used when previewing onboarding guides via DebugMenu. */
export const DEBUG_SHARED_LINK_TARGET: SharedLinkTargetInfo = {
  repoName: 'admin',
  repoKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
  remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
  commitHash: 'ce842e7172f994cc5c1bb7163ae2820f58b9d334',
  filePath: 'storespeed/boot.go',
  viewMode: 'diff',
}

let holdExploreLoading = false
let previewGapStrip = false
let holdGapLoading = false
let previewAgentBgRun = false
let previewAgentAutoTask = false
let previewAgentCardReply = false
let previewApprovalKind: DebugApprovalPreviewKind = 'none'
let previewFolderGuide: FolderGuidePreviewMode = 'off'
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getGitUiDebugHoldExploreLoading() {
  return holdExploreLoading
}

export function setGitUiDebugHoldExploreLoading(next: boolean) {
  if (holdExploreLoading === next) return
  holdExploreLoading = next
  emit()
}

export function useGitUiDebugHoldExploreLoading() {
  return useSyncExternalStore(subscribe, getGitUiDebugHoldExploreLoading, getGitUiDebugHoldExploreLoading)
}

export function getGitUiDebugPreviewGapStrip() {
  return previewGapStrip
}

export function setGitUiDebugPreviewGapStrip(next: boolean) {
  if (previewGapStrip === next) return
  previewGapStrip = next
  emit()
}

export function useGitUiDebugPreviewGapStrip() {
  return useSyncExternalStore(subscribe, getGitUiDebugPreviewGapStrip, getGitUiDebugPreviewGapStrip)
}

export function getGitUiDebugHoldGapLoading() {
  return holdGapLoading
}

export function setGitUiDebugHoldGapLoading(next: boolean) {
  if (holdGapLoading === next) return
  holdGapLoading = next
  emit()
}

export function useGitUiDebugHoldGapLoading() {
  return useSyncExternalStore(subscribe, getGitUiDebugHoldGapLoading, getGitUiDebugHoldGapLoading)
}

export function getGitUiDebugPreviewAgentBgRun() {
  return previewAgentBgRun
}

export function setGitUiDebugPreviewAgentBgRun(next: boolean) {
  if (previewAgentBgRun === next) return
  previewAgentBgRun = next
  emit()
}

export function useGitUiDebugPreviewAgentBgRun() {
  return useSyncExternalStore(subscribe, getGitUiDebugPreviewAgentBgRun, getGitUiDebugPreviewAgentBgRun)
}

export function getGitUiDebugPreviewApprovalKind(): DebugApprovalPreviewKind {
  return previewApprovalKind
}

export function setGitUiDebugPreviewApprovalKind(next: DebugApprovalPreviewKind) {
  if (previewApprovalKind === next) return
  previewApprovalKind = next
  emit()
}

export function useGitUiDebugPreviewApprovalKind(): DebugApprovalPreviewKind {
  return useSyncExternalStore(subscribe, getGitUiDebugPreviewApprovalKind, getGitUiDebugPreviewApprovalKind)
}

export function getGitUiDebugPreviewAgentAutoTask() {
  return previewAgentAutoTask
}

export function setGitUiDebugPreviewAgentAutoTask(next: boolean) {
  if (previewAgentAutoTask === next) return
  previewAgentAutoTask = next
  emit()
}

export function useGitUiDebugPreviewAgentAutoTask() {
  return useSyncExternalStore(subscribe, getGitUiDebugPreviewAgentAutoTask, getGitUiDebugPreviewAgentAutoTask)
}

export function getGitUiDebugPreviewAgentCardReply() {
  return previewAgentCardReply
}

export function setGitUiDebugPreviewAgentCardReply(next: boolean) {
  if (previewAgentCardReply === next) return
  previewAgentCardReply = next
  emit()
}

export function useGitUiDebugPreviewAgentCardReply() {
  return useSyncExternalStore(subscribe, getGitUiDebugPreviewAgentCardReply, getGitUiDebugPreviewAgentCardReply)
}

export function getGitUiDebugPreviewFolderGuide(): FolderGuidePreviewMode {
  return previewFolderGuide
}

export function setGitUiDebugPreviewFolderGuide(next: FolderGuidePreviewMode) {
  if (previewFolderGuide === next) return
  previewFolderGuide = next
  emit()
}

export function useGitUiDebugPreviewFolderGuide(): FolderGuidePreviewMode {
  return useSyncExternalStore(subscribe, getGitUiDebugPreviewFolderGuide, getGitUiDebugPreviewFolderGuide)
}

/** Resolve props for `GitLogNoRepoState` when a debug guide preview mode is active. */
export function resolveFolderGuidePreviewProps(mode: FolderGuidePreviewMode, liveError: string): { error: string; sharedTargetOverride?: SharedLinkTargetInfo | null } {
  if (mode === 'off') return { error: liveError }
  if (mode === 'shared_link') {
    return {
      error: 'RESOURCE_UNRESOLVED: debug preview',
      sharedTargetOverride: DEBUG_SHARED_LINK_TARGET,
    }
  }
  if (mode === 'reauth') {
    return {
      error: 'PERMISSION_REQUIRED: debug preview',
      sharedTargetOverride: DEBUG_SHARED_LINK_TARGET,
    }
  }
  return { error: '', sharedTargetOverride: null }
}
