'use client'

import { usePathname } from 'next/navigation'
import React, { type ReactNode } from 'react'

import { AgentWorkspace } from '@/components/git/agent/AgentWorkspace'
import { GitAgentBar } from '@/components/git/agent/GitAgentBar'
import { AgentSpotlightNavigator } from '@/components/git/agent/spotlight/AgentSpotlightNavigator'
import { EdgeGitAuthModal } from '@/components/git/EdgeGitAuthModal'
import { EdgeHandleReauthModal } from '@/components/git/EdgeHandleReauthModal'
import { GitRecoveryDebug } from '@/components/git/GitRecoveryDebug'
import { LocalPermissionModal } from '@/components/git/LocalPermissionModal'
import { useWorkspaceLogsWebMcp } from '@/components/layout/useWorkspaceLogsWebMcp'
import { UndoToastViewport } from '@/components/undo-toast/UndoToastProvider'
import { stripLocalPrefix } from '@/lib/git/route-mode'

export function WorkspaceShell({ header, children }: { header?: ReactNode; children: ReactNode }) {
  useWorkspaceLogsWebMcp()
  const pathname = usePathname() || ''
  const logicalPath = stripLocalPrefix(pathname)
  const hideAgent = logicalPath.startsWith('/dev') || logicalPath.startsWith('/admin')

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-row overflow-hidden">
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {header}
        {children}
        {!hideAgent && (
          <>
            <AgentSpotlightNavigator />
            <GitAgentBar />
          </>
        )}
        <UndoToastViewport />
      </div>
      {!hideAgent && <AgentWorkspace />}
      <EdgeGitAuthModal />
      <LocalPermissionModal />
      <EdgeHandleReauthModal />
      {process.env.NODE_ENV === 'development' ? <GitRecoveryDebug /> : null}
    </div>
  )
}
