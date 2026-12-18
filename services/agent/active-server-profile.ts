import type { AgentModelProfile } from '@/lib/agent/model-profiles'
import { AGENT_PRESETS, type EphemeralAgentConfig } from '@/lib/agent/types'
import { listStoredProfiles } from '@/lib/security/credential-vault'
import { getClientTeamBindingStatus, isPersonalModelMutationLocked, resolveUnsealedTeamBindingAuth } from '@/services/team/client-binding'
import { readCachedTeamProfiles } from '@/services/team/scoped-profile-store'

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
 * Resolves the active server-side Agent LLM profile (preferring bound Team Server LLM Gateway when connected).
 */
export function resolveActiveServerLlmTarget(): ActiveServerLlmTarget | null {
  const teamAuth = resolveUnsealedTeamBindingAuth()
  if (teamAuth?.snapshot.llmGateway?.models?.length) {
    const models = teamAuth.snapshot.llmGateway.models.filter((m) => m.enabled && m.purpose !== 'embedding')
    const chosenModel =
      models.find((m) => m.purpose === 'specialist' && m.isDefault) || models.find((m) => m.purpose === 'specialist') || models.find((m) => m.isDefault) || models[0]
    if (chosenModel) {
      return {
        profileId: `team:${chosenModel.id}`,
        profileName: `[Team] ${chosenModel.name}`,
        config: {
          provider: 'openai',
          baseUrl: `${teamAuth.serverOrigin}/api/team/llm`,
          apiKey: teamAuth.token,
          hasApiKey: true,
          model: chosenModel.id,
          stream: false,
          temperature: 0.1,
        },
      }
    }
  }

  const teamStatus = getClientTeamBindingStatus()
  if (teamStatus.connected && !teamStatus.paused && teamStatus.serverOrigin && teamStatus.user?.id) {
    if (isPersonalModelMutationLocked()) return null
    const cachedTeam = readCachedTeamProfiles(teamStatus.serverOrigin, teamStatus.user.id)
    if (!cachedTeam || cachedTeam.profiles.length === 0) return null
    const active = cachedTeam.profiles.find((p) => p.id === cachedTeam.activeId)
    const chosen = isProfileRunnableOnServer(active) ? active : cachedTeam.profiles.find((p) => isProfileRunnableOnServer(p))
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
