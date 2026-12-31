import React from 'react'

import { WorkdeskPulseShell } from '@/components/workdesk/pulse/WorkdeskPulseShell'

/**
 * Shared local-mode layout keeping Workdesk tab navigation and repo sidebar mounted across subpage switches.
 */
export default function LocalWorkdeskLayout({ children }: { children: React.ReactNode }) {
  return <WorkdeskPulseShell>{children}</WorkdeskPulseShell>
}
