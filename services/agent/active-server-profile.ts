import type { AgentModelProfile } from '@/lib/agent/model-profiles'
import { AGENT_PRESETS, type EphemeralAgentConfig } from '@/lib/agent/types'
import { listStoredProfiles } from '@/lib/security/credential-vault'

export interface ActiveServerLlmTarget {
  profileId: string
  profileName: string
  config: EphemeralAgentConfig
}

const BROWSER_ONLY_PROVIDERS = new Set(['browser-ai', 'browser-local'])

function isProfileRunnableOnServer(profile: AgentModelProfile | undefined): profile is AgentModelProfile {
  if (!profile?.config) return false
  const provider = profile.config.provider
  if (BROWSER_ONLY_PROVIDERS.has(provider)) return false
  const preset = AGENT_PRESETS[provider]
  if (!preset) return false
  if (preset.requiresKey && !profile.config.hasApiKey) return false
  return true
}

/**
 * Resolves the active server-side Agent LLM profile (falling back to the first runnable stored profile).
 */
export function resolveActiveServerLlmTarget(): ActiveServerLlmTarget | null {
  const stored = listStoredProfiles()
  if (!stored || stored.profiles.length === 0) return null

  const active = stored.profiles.find((p) => p.id === stored.activeId)
  const chosen = isProfileRunnableOnServer(active) ? active : stored.profiles.find((p) => isProfileRunnableOnServer(p))
  if (!chosen) return null

  return {
    profileId: chosen.id,
    profileName: chosen.name || chosen.config.model || chosen.config.provider,
    config: {
      ...chosen.config,
      stream: false,
      temperature: 0.1,
    },
  }
}

/**
 * Extracts and parses a JSON object from an LLM response (handling optional markdown code fences).
 */
export function parseJsonObjectFromLlm<T = Record<string, unknown>>(rawContent: string): T | null {
  const trimmed = rawContent.trim()
  if (!trimmed) return null

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenceMatch?.[1]?.trim() || trimmed

  try {
    return JSON.parse(candidate) as T
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T
      } catch {
        return null
      }
    }
    return null
  }
}
