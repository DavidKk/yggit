'use client'

import { type ReactNode } from 'react'

import { DebugMenu } from '@/components/debug/DebugMenu'
import { DebugMenuProvider } from '@/components/debug/registry'
import { pageShell } from '@/components/layoutClasses'
import { usePreventHistoryNavigation } from '@/lib/ui/prevent-history-navigation'

/** Global shell: provides top-level layout container and module-scoped dev DebugMenu host. */
export function AppShell({ children }: { children: ReactNode }) {
  usePreventHistoryNavigation()

  return (
    <DebugMenuProvider>
      <div className={pageShell}>
        {process.env.NODE_ENV === 'development' ? <DebugMenu /> : null}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
      </div>
    </DebugMenuProvider>
  )
}
