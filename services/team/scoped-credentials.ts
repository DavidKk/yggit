import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import type { PersonalAuthMethod } from '@/lib/git/platform-auth-registry'
import type { GitProjectHost } from '@/lib/git/types'
import { computeTeamScopeHash } from '@/lib/team/scoped-user-config'

import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from './client-binding'

export function resolveScopedCredentialsFilePath(baseDir: string): string {
  const status = getClientTeamBindingStatus()
  if (status.connected && !status.paused && status.serverOrigin && status.user?.id) {
    const hash = computeTeamScopeHash(status.serverOrigin, status.user.id)
    return path.join(baseDir, `credentials.team-${hash}.json`)
  }
  return path.join(baseDir, 'credentials.json')
}

export async function syncTeamCredentialUpsert(input: {
  host: Exclude<GitProjectHost, 'local'>
  origin: string
  token: string
  username?: string
  authMethod?: PersonalAuthMethod
}): Promise<void> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || status.paused) return
  try {
    await forwardAuthenticatedTeamRequest('/api/team/credentials', {
      method: 'POST',
      body: JSON.stringify({
        origin: input.origin.trim().replace(/\/+$/, ''),
        provider: input.host,
        username: input.username || status.user?.username || 'member',
        authMethod: input.authMethod || 'pat',
        token: input.token,
      }),
    })
  } catch {
    // Keep isolated local team cache intact on transient offline errors
  }
}

export async function syncTeamCredentialDelete(originUrl: string): Promise<void> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || status.paused) return
  const origin = originUrl.trim().replace(/\/+$/, '')
  if (!origin) return
  try {
    await forwardAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(origin)}`, {
      method: 'DELETE',
    })
  } catch {
    // Ignore transient network errors
  }
}

export interface TeamPlatformCredentialSecretRecord {
  origin: string
  provider: Exclude<GitProjectHost, 'local'>
  username: string
  authMethod: PersonalAuthMethod
  token: string
}

/**
 * Fetches encrypted credentials stored on Team Server for the active bound user so fresh devices
 * can hydrate the isolated per-team credential cache without touching Personal credentials.
 */
export async function fetchAllTeamCredentialsWithSecrets(): Promise<TeamPlatformCredentialSecretRecord[]> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || status.paused) return []
  try {
    const listRes = await forwardAuthenticatedTeamRequest('/api/team/credentials')
    if (!listRes.ok) return []
    const listJson = (await listRes.json().catch(() => null)) as {
      ok?: boolean
      data?: {
        credentials?: Array<{ origin?: string; provider?: string }>
      }
    } | null
    const entries = listJson?.data?.credentials
    if (!Array.isArray(entries) || entries.length === 0) return []

    const detailed = await Promise.all(
      entries.map(async (item): Promise<TeamPlatformCredentialSecretRecord | null> => {
        const origin = typeof item.origin === 'string' ? item.origin.trim() : ''
        if (!origin) return null
        try {
          const detailRes = await forwardAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(origin)}`)
          if (!detailRes.ok) return null
          const detailJson = (await detailRes.json().catch(() => null)) as {
            ok?: boolean
            data?: {
              credential?: {
                origin?: string
                provider?: string
                username?: string
                authMethod?: string
                token?: string
              } | null
            }
          } | null
          const cred = detailJson?.data?.credential
          if (!cred?.token || (cred.provider !== 'github' && cred.provider !== 'gitlab')) return null
          return {
            origin: cred.origin || origin,
            provider: cred.provider,
            username: cred.username || 'member',
            authMethod: cred.authMethod === 'oauth' ? 'oauth' : 'pat',
            token: cred.token,
          }
        } catch {
          return null
        }
      })
    )
    return detailed.filter((item): item is TeamPlatformCredentialSecretRecord => Boolean(item))
  } catch {
    return []
  }
}

export async function hydrateScopedTeamCredentials(): Promise<void> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || status.paused || !status.serverOrigin || !status.user?.id) return
  const remote = await fetchAllTeamCredentialsWithSecrets()
  if (remote.length === 0) return

  const file = resolveScopedCredentialsFilePath(path.join(DATA_DIR, 'git-projects'))
  let existing: Array<Record<string, unknown>> = []
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { credentials?: unknown }
      if (Array.isArray(parsed?.credentials)) {
        existing = parsed.credentials as Array<Record<string, unknown>>
      }
    }
  } catch {
    existing = []
  }

  let changed = false
  for (const item of remote) {
    const root = item.origin.trim().toLowerCase().replace(/\/+$/, '')
    const matchIdx = existing.findIndex(
      (cur) =>
        cur.host === item.provider &&
        String(cur.baseUrl || '')
          .toLowerCase()
          .replace(/\/+$/, '') === root
    )
    const entry = {
      id: matchIdx !== -1 && typeof existing[matchIdx]?.id === 'string' ? existing[matchIdx].id : `team-cred-${Buffer.from(root).toString('base64url').slice(0, 12)}`,
      host: item.provider,
      baseUrl: item.origin,
      label: item.username,
      username: item.username,
      token: item.token,
      authMethod: item.authMethod,
      updatedAt: Date.now(),
    }
    if (matchIdx === -1) {
      existing.push(entry)
      changed = true
    } else if (existing[matchIdx]?.token !== item.token) {
      existing[matchIdx] = { ...existing[matchIdx], ...entry }
      changed = true
    }
  }

  if (changed) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ credentials: existing }, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  }
}
