'use client'

import { useMemo } from 'react'

import { type DebugRegistration, useDebugMenuRegistration } from '@/components/debug/registry'
import {
  setGitUiDebugPreviewAgentAutoTask,
  setGitUiDebugPreviewAgentBgRun,
  setGitUiDebugPreviewAgentCardReply,
  setGitUiDebugPreviewApprovalKind,
  useGitUiDebugPreviewAgentAutoTask,
  useGitUiDebugPreviewAgentBgRun,
  useGitUiDebugPreviewAgentCardReply,
  useGitUiDebugPreviewApprovalKind,
} from '@/components/git/git-ui-debug'
import { useT } from '@/components/i18n/LocaleProvider'

export function AgentStatusBubbleDebug() {
  const t = useT()
  const previewBgRun = useGitUiDebugPreviewAgentBgRun()
  const previewAutoTask = useGitUiDebugPreviewAgentAutoTask()
  const previewCardReply = useGitUiDebugPreviewAgentCardReply()
  const previewApprovalKind = useGitUiDebugPreviewApprovalKind()

  const registration = useMemo<DebugRegistration>(
    () => ({
      id: 'agent:ui',
      order: 20,
      title: t('debug.agentTitle') || 'Yggi Agent',
      actions: [
        {
          id: 'agent-bg-run-preview',
          label: t('debug.agentBgRunPreview') || 'Preview Background Run Bubble',
          active: previewBgRun,
          run: () => setGitUiDebugPreviewAgentBgRun(!previewBgRun),
        },
        {
          id: 'agent-auto-task-preview',
          label: t('debug.agentAutoTaskPreview') || 'Preview Workdesk Auto-Task',
          active: previewAutoTask,
          run: () => setGitUiDebugPreviewAgentAutoTask(!previewAutoTask),
        },
        {
          id: 'agent-card-reply-preview',
          label: t('debug.agentCardReplyPreview') || 'Preview Completed Card Reply Quote',
          active: previewCardReply,
          run: () => setGitUiDebugPreviewAgentCardReply(!previewCardReply),
        },
        {
          id: 'agent-approval-preview-grouping',
          label: t('debug.agentApprovalGroupingPreview') || 'Preview Grouping Approval Card',
          active: previewApprovalKind === 'grouping',
          run: () => setGitUiDebugPreviewApprovalKind(previewApprovalKind === 'grouping' ? 'none' : 'grouping'),
        },
        {
          id: 'agent-approval-preview-files',
          label: t('debug.agentApprovalFilesPreview') || 'Preview File Stage Checklist',
          active: previewApprovalKind === 'files',
          run: () => setGitUiDebugPreviewApprovalKind(previewApprovalKind === 'files' ? 'none' : 'files'),
        },
        {
          id: 'agent-approval-preview-worktrees',
          label: t('debug.agentApprovalWorktreesPreview') || 'Preview Worktree Prune Checklist',
          active: previewApprovalKind === 'worktrees',
          run: () => setGitUiDebugPreviewApprovalKind(previewApprovalKind === 'worktrees' ? 'none' : 'worktrees'),
        },
        {
          id: 'agent-approval-preview-tags',
          label: t('debug.agentApprovalTagsPreview') || 'Preview Tag Delete Checklist',
          active: previewApprovalKind === 'tags',
          run: () => setGitUiDebugPreviewApprovalKind(previewApprovalKind === 'tags' ? 'none' : 'tags'),
        },
      ],
    }),
    [previewApprovalKind, previewAutoTask, previewBgRun, previewCardReply, t]
  )

  useDebugMenuRegistration(registration)
  return null
}
