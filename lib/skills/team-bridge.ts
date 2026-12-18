import type { TeamSkillEntry } from '@/lib/team/types'

import { parseSkillMarkdown } from './parser'
import type { SkillDescriptor } from './types'

const TEAM_SKILLS_STORAGE_KEY = 'yggit.skills.team_managed.v1'

let cachedTeamSkills: SkillDescriptor[] | null = null

function convertEntryToSkillDescriptor(entry: TeamSkillEntry): SkillDescriptor {
  const parsed = parseSkillMarkdown(entry.content || '')
  const ts = entry.updatedAt ? Date.parse(entry.updatedAt) || Date.now() : Date.now()
  return {
    id: `team:${entry.id}`,
    name: entry.name || parsed.name || entry.id,
    description: entry.description || parsed.description || '',
    source: {
      type: entry.sourceType === 'github' ? 'github' : 'remote',
      uri: entry.sourceUri || `team://${entry.id}`,
      ...(entry.sourceBranch ? { branch: entry.sourceBranch } : {}),
      ...(entry.sourceDirectory ? { directory: entry.sourceDirectory } : {}),
    },
    content: entry.content || '',
    ...(parsed.triggers ? { triggers: parsed.triggers } : {}),
    ...(parsed.compactHint ? { compactHint: parsed.compactHint } : {}),
    readOnly: true,
    teamManaged: true,
    enabled: entry.enabled !== false,
    trusted: true,
    createdAt: ts,
    updatedAt: ts,
  }
}

export function syncManagedTeamSkills(entries: TeamSkillEntry[]): boolean {
  const next = entries.filter((e) => e && e.enabled !== false).map(convertEntryToSkillDescriptor)
  const serialized = JSON.stringify(next)
  const prevSerialized = cachedTeamSkills ? JSON.stringify(cachedTeamSkills) : null
  cachedTeamSkills = next

  if (typeof window !== 'undefined') {
    try {
      const existingRaw = window.localStorage.getItem(TEAM_SKILLS_STORAGE_KEY)
      if (next.length === 0) {
        if (existingRaw) window.localStorage.removeItem(TEAM_SKILLS_STORAGE_KEY)
      } else if (existingRaw !== serialized) {
        window.localStorage.setItem(TEAM_SKILLS_STORAGE_KEY, serialized)
      }
      return existingRaw !== (next.length === 0 ? null : serialized)
    } catch {
      return prevSerialized !== serialized
    }
  }
  return prevSerialized !== serialized
}

export function getManagedTeamSkills(): SkillDescriptor[] {
  if (cachedTeamSkills) return cachedTeamSkills
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(TEAM_SKILLS_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          cachedTeamSkills = parsed as SkillDescriptor[]
          return cachedTeamSkills
        }
      }
    } catch {
      // Ignore invalid localStorage cache
    }
  }
  cachedTeamSkills = []
  return cachedTeamSkills
}
