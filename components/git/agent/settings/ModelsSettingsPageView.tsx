'use client'

import React from 'react'

import { AgentSettingsShell } from './AgentSettingsShell'
import { ModelChannelSection } from './ModelChannelSection'

/**
 * Dedicated route view for `/settings/models` and `/local/settings/models`.
 * Imports only the shell and model channel list so navigation does not compile or bundle unrelated settings tabs.
 */
export function ModelsSettingsPageView() {
  return (
    <AgentSettingsShell section="models">
      <ModelChannelSection />
    </AgentSettingsShell>
  )
}
