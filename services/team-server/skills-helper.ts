import crypto from 'node:crypto'

import type { MrCustomCheckRule } from '@/lib/git/mr-check-events'
import type { TeamSkillEntry, TeamUserSummary } from '@/lib/team/types'

export function normalizeTeamSkillEntry(raw: Record<string, unknown>, existing?: TeamSkillEntry): TeamSkillEntry {
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : existing?.id || `tsk_${crypto.randomBytes(6).toString('hex')}`
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : existing?.name || id
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : existing?.description || ''
  const content = typeof raw.content === 'string' ? raw.content : existing?.content || ''
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : (existing?.enabled ?? true)
  const groupIds = Array.isArray(raw.groupIds)
    ? [...new Set(raw.groupIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()))]
    : existing?.groupIds

  const sourceType: TeamSkillEntry['sourceType'] = raw.sourceType === 'github' || raw.sourceType === 'local' ? raw.sourceType : existing?.sourceType || 'local'
  const sourceUri = typeof raw.sourceUri === 'string' ? raw.sourceUri.trim() : existing?.sourceUri
  const sourceBranch = typeof raw.sourceBranch === 'string' ? raw.sourceBranch.trim() : existing?.sourceBranch
  const sourceDirectory = typeof raw.sourceDirectory === 'string' ? raw.sourceDirectory.trim() : existing?.sourceDirectory

  return {
    id,
    name,
    description,
    content,
    enabled,
    ...(groupIds && groupIds.length > 0 ? { groupIds } : {}),
    sourceType,
    ...(sourceUri ? { sourceUri } : {}),
    ...(sourceBranch ? { sourceBranch } : {}),
    ...(sourceDirectory ? { sourceDirectory } : {}),
    updatedAt: new Date().toISOString(),
  }
}

export function upsertTeamSkillsList(current: TeamSkillEntry[], incoming: Array<Record<string, unknown>>): TeamSkillEntry[] {
  const next = [...current]
  for (const item of incoming) {
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    const idx = id ? next.findIndex((s) => s.id === id) : -1
    const normalized = normalizeTeamSkillEntry(item, idx >= 0 ? next[idx] : undefined)
    if (idx >= 0) next[idx] = normalized
    else next.push(normalized)
  }
  return next
}

export function filterTeamSkillsForUser(skills: TeamSkillEntry[], user: TeamUserSummary): TeamSkillEntry[] {
  const userGroupSet = new Set(Array.isArray(user.groupIds) ? user.groupIds : [])
  return skills.filter((skill) => {
    if (!skill.enabled) return false
    if (!skill.groupIds || skill.groupIds.length === 0) return true
    return skill.groupIds.some((gid) => userGroupSet.has(gid))
  })
}

/**
 * Filters team MR check rules by user group membership.
 * Preserves `rule.enabled` state (including disabled rules within the user's group scope)
 * so repository-level `.yggit.json` `requiredMrCheckIds` can activate pre-approved rules per repo.
 */
export function filterMrCheckRulesForUser(rules: MrCustomCheckRule[], user: TeamUserSummary): MrCustomCheckRule[] {
  const userGroupSet = new Set(Array.isArray(user.groupIds) ? user.groupIds : [])
  return rules.filter((rule) => {
    if (!rule.groupIds || rule.groupIds.length === 0) return true
    return rule.groupIds.some((gid) => userGroupSet.has(gid))
  })
}
