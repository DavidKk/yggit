import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import type { AgentModelProfile } from '@/lib/agent/model-profiles'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { getClientTeamBindingStatus, isPersonalModelMutationLocked } from '@/services/team/client-binding'
import { deleteScopedStoredProfile, listScopedStoredProfiles, saveScopedStoredProfile, setActiveScopedStoredProfile } from '@/services/team/scoped-profile-store'

export const runtime = 'nodejs'

function buildTeamVirtualProfiles() {
  const status = getClientTeamBindingStatus()
  if (!status.connected || !status.llmGateway?.models?.length) return null
  const chatModels = status.llmGateway.models.filter((m) => m.enabled && m.purpose !== 'embedding')
  if (chatModels.length === 0) return null
  const profiles: AgentModelProfile[] = chatModels.map((m) => ({
    id: `team:${m.id}`,
    name: `[Team] ${m.name}`,
    config: {
      provider: 'openai',
      baseUrl: '/api/git/agent/gateway',
      model: m.model,
      hasApiKey: true,
      temperature: 0.2,
      stream: false,
    },
  }))
  const def = chatModels.find((m) => m.isDefault) || chatModels[0]!
  return {
    activeId: `team:${def.id}`,
    profiles,
  }
}

export const GET = defineApiRoute('get:/api/git/agent/profiles', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  const teamLocked = isPersonalModelMutationLocked()
  const teamProfiles = buildTeamVirtualProfiles()
  if (teamLocked && teamProfiles) {
    return apiOk({ stored: teamProfiles, teamLocked: true })
  }
  const data = await listScopedStoredProfiles()
  return apiOk({
    stored: teamProfiles && (!data || data.profiles.length === 0) ? teamProfiles : data,
    teamLocked,
  })
})

export const POST = defineApiRoute('post:/api/git/agent/profiles', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  if (isPersonalModelMutationLocked()) {
    return apiError(403, 'FORBIDDEN', 'Model profiles are centrally managed by your Team Server administrator')
  }
  try {
    const body = (await request.json()) as {
      action?: string
      profileId?: string
      profile?: AgentModelProfile
      clearApiKey?: boolean
      setActive?: boolean
    }

    if (body?.action === 'select' && body.profileId) {
      const stored = await setActiveScopedStoredProfile(body.profileId)
      return apiOk({ stored })
    }

    if (!body?.profile || typeof body.profile.id !== 'string' || !body.profile.config) {
      return apiBadRequest('Invalid profile payload')
    }

    const stored = await saveScopedStoredProfile(body.profile, {
      clearApiKey: Boolean(body.clearApiKey),
      setActive: body.setActive !== false,
    })
    return apiOk({ stored })
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to save profile')
  }
})

export const DELETE = defineApiRoute('delete:/api/git/agent/profiles', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied
  if (isPersonalModelMutationLocked()) {
    return apiError(403, 'FORBIDDEN', 'Model profiles are centrally managed by your Team Server administrator')
  }
  const url = new URL(request.url)
  const id = url.searchParams.get('id')?.trim()
  if (!id) {
    return apiBadRequest('Missing profile id')
  }
  const stored = await deleteScopedStoredProfile(id)
  return apiOk({ stored })
})
