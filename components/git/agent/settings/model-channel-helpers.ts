import { AGENT_PRESETS, type AgentProviderType } from '@/lib/agent/types'

export interface ProviderSelectOption {
  value: string
  label: string
  divider?: boolean
}

const PROVIDER_GROUPS: AgentProviderType[][] = [
  ['browser-ai', 'browser-local', 'ollama', 'local-sdk', 'magpie'],
  ['vercel-free', 'kilo-free', 'chatgpt', 'openai', 'claude', 'gemini', 'deepseek', 'byop'],
  ['claude-cli', 'codex-cli', 'antigravity-cli', 'cursor-cli', 'gemini-cli'],
]

/**
 * Builds grouped provider options filtering CLI adapters cleanly by local vs edge driver mode.
 */
export function buildProviderSelectOptions(
  isLocalMode: boolean,
  detectedClis: Record<string, { command: string; installed: boolean }>,
  currentProvider: AgentProviderType
): ProviderSelectOption[] {
  const seen = new Set<AgentProviderType>()
  const items: ProviderSelectOption[] = []

  for (const providers of PROVIDER_GROUPS) {
    const available = providers.filter((value) => {
      if (!(value in AGENT_PRESETS) || seen.has(value)) return false
      return isLocalMode || !AGENT_PRESETS[value].isCli || value === currentProvider
    })
    if (available.length === 0) continue

    const needsDivider = items.length > 0
    available.forEach((value, idx) => {
      seen.add(value)
      const def = AGENT_PRESETS[value]
      const cliInfo = def.cliAdapter ? detectedClis[def.cliAdapter] : undefined
      const suffix = def.isCli && cliInfo ? (cliInfo.installed ? ' (Installed)' : ' (Not detected)') : ''
      items.push({
        value,
        label: `${def.name}${suffix}`,
        ...(needsDivider && idx === 0 ? { divider: true } : {}),
      })
    })
  }

  return items
}
