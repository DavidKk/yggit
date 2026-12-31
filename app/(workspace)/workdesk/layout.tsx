import React from 'react'

import { WorkdeskPulseShell } from '@/components/workdesk/pulse/WorkdeskPulseShell'

/**
 * Shared layout keeping Workdesk tab navigation and repo sidebar mounted across subpage switches.
 */
export default function WorkdeskLayout({ children }: { children: React.ReactNode }) {
  return <WorkdeskPulseShell>{children}</WorkdeskPulseShell>
}
