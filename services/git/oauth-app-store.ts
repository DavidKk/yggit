import fs from 'node:fs'
import path from 'node:path'

import { ROOT_PATH } from '@/constants/paths'
import type { GitProjectHost } from '@/lib/git/types'

const DIR = path.join(ROOT_PATH, 'data', 'git-projects')
const OAUTH_APPS = path.join(DIR, 'oauth-apps.json')

type StoredOAuthAppConfig = {
  provider: Exclude<GitProjectHost, 'local'>
  origin: string
  clientId: string
  clientSecret?: string
}

function readOAuthApps(): StoredOAuthAppConfig[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(OAUTH_APPS, 'utf8')) as { apps?: StoredOAuthAppConfig[] }
    return Array.isArray(parsed.apps) ? parsed.apps : []
  } catch {
    return []
  }
}

function writeOAuthApps(apps: StoredOAuthAppConfig[]) {
  fs.mkdirSync(DIR, { recursive: true })
  fs.writeFileSync(OAUTH_APPS, JSON.stringify({ apps }, null, 2))
}

/** Look up remembered host-side OAuth Client ID and optional Client Secret for an origin. */
export function findLocalOAuthAppConfig(provider: Exclude<GitProjectHost, 'local'>, originUrl: string): { clientId: string; clientSecret?: string } | null {
  const root = originUrl.trim().toLowerCase().replace(/\/$/, '')
  if (!root) return null
  const found = readOAuthApps().find((item) => item.provider === provider && item.origin.toLowerCase().replace(/\/$/, '') === root)
  if (!found?.clientId) return null
  return { clientId: found.clientId, clientSecret: found.clientSecret || undefined }
}

/** Save or update remembered host-side OAuth Client ID / Secret for an origin. */
export function saveLocalOAuthAppConfig(input: {
  provider: Exclude<GitProjectHost, 'local'>
  origin: string
  clientId: string
  clientSecret?: string
  clearSecret?: boolean
}): void {
  const cleanOrigin = input.origin.trim().replace(/\/$/, '')
  const cleanClientId = input.clientId.trim()
  if (!cleanOrigin || !cleanClientId) return
  const root = cleanOrigin.toLowerCase()
  const apps = readOAuthApps()
  const existing = apps.find((item) => item.provider === input.provider && item.origin.toLowerCase().replace(/\/$/, '') === root)
  const cleanSecret = input.clientSecret?.trim() || undefined
  const nextEntry: StoredOAuthAppConfig = existing || {
    provider: input.provider,
    origin: cleanOrigin,
    clientId: cleanClientId,
  }
  nextEntry.clientId = cleanClientId
  if (cleanSecret) {
    nextEntry.clientSecret = cleanSecret
  } else if (input.clearSecret) {
    delete nextEntry.clientSecret
  }
  if (!existing) apps.push(nextEntry)
  writeOAuthApps(apps)
}

/** Delete remembered host-side OAuth Client ID / Secret for an origin. */
export function deleteLocalOAuthAppConfig(provider: Exclude<GitProjectHost, 'local'>, originUrl: string): boolean {
  const root = originUrl.trim().toLowerCase().replace(/\/$/, '')
  if (!root) return false
  const apps = readOAuthApps()
  const filtered = apps.filter((item) => !(item.provider === provider && item.origin.toLowerCase().replace(/\/$/, '') === root))
  if (filtered.length === apps.length) return false
  writeOAuthApps(filtered)
  return true
}
