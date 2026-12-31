'use client'

import { usePathname } from 'next/navigation'
import React, { type ReactNode } from 'react'

import { AgentWorkspace } from '@/components/git/agent/AgentWorkspace'
import { GitAgentBar } from '@/components/git/agent/GitAgentBar'
import { AgentSpotlightNavigator } from '@/components/git/agent/spotlight/AgentSpotlightNavigator'
import { EdgeGitAuthModal } from '@/components/git/EdgeGitAuthModal'
import { EdgeHandleReauthModal } from '@/components/git/EdgeHandleReauthModal'
import { LocalPermissionModal } from '@/components/git/LocalPermissionModal'
import { PendingOAuthReturnHandler } from '@/components/git/PendingOAuthReturnHandler'
import { useWorkspaceLogsWebMcp } from '@/components/layout/useWorkspaceLogsWebMcp'
import { MobileAgentSidebarOverlay } from '@/components/mobile-app/agent/MobileAgentSidebarOverlay'
import { EdgeTeamAuthGate } from '@/components/team/EdgeTeamAuthGate'
import { UndoToastViewport } from '@/components/undo-toast/UndoToastProvider'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import { useMobileShellActive } from '@/lib/mobile-app/runtime-config'

export function WorkspaceShell({ header, children }: { header?: ReactNode; children: ReactNode }) {
  useWorkspaceLogsWebMcp()
  const pathname = usePathname() || ''
  const logicalPath = stripLocalPrefix(pathname)
  const hideAgent = logicalPath.startsWith('/dev')
  const isMobileShell = useMobileShellActive()
  const isWorkdeskRoute = logicalPath === '/workdesk' || logicalPath.startsWith('/workdesk/')
  const useMobileAgentDrawer = isMobileShell && isWorkdeskRoute

  return (
    <EdgeTeamAuthGate>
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
        {!hideAgent && (useMobileAgentDrawer ? <MobileAgentSidebarOverlay /> : <AgentWorkspace />)}
        <EdgeGitAuthModal />
        <LocalPermissionModal />
        <EdgeHandleReauthModal />
        <PendingOAuthReturnHandler />
      </div>
    </EdgeTeamAuthGate>
  )
}
