import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import { SettingsLayoutFrame } from '@/components/git/agent/settings/SettingsLayoutFrame'

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
}

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <SettingsLayoutFrame>{children}</SettingsLayoutFrame>
}
