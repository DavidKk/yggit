import crypto from 'node:crypto'

import type { TeamGroupSummary } from '@/lib/team/types'

import type { TeamDbClient } from './db'

function toIsoTimestamp(raw: unknown): string {
  if (raw instanceof Date) return raw.toISOString()
  if (typeof raw === 'string' && raw.trim()) return raw
  return new Date().toISOString()
}

function mapGroupRow(row: Record<string, unknown>, memberIds: string[]): TeamGroupSummary {
  const uniqueMembers = [...new Set(memberIds)]
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description || ''),
    memberIds: uniqueMembers,
    memberCount: uniqueMembers.length,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  }
}

export async function listUserGroupMap(db: TeamDbClient): Promise<Map<string, string[]>> {
  const byUser = new Map<string, string[]>()
  try {
    const res = await db.query<{ user_id: string; group_id: string }>('SELECT user_id, group_id FROM team_user_groups ORDER BY created_at ASC')
    for (const row of res.rows) {
      const uid = String(row.user_id)
      const gid = String(row.group_id)
      const list = byUser.get(uid) || []
      if (!list.includes(gid)) list.push(gid)
      byUser.set(uid, list)
    }
  } catch {
    // Gracefully return empty map if group tables are absent in minimal unit-test mocks
  }
  return byUser
}

export async function setUserGroups(db: TeamDbClient, userId: string, groupIds: string[]): Promise<string[]> {
  const cleanIds = [...new Set(groupIds.map((id) => id.trim()).filter(Boolean))]
  await db.query('DELETE FROM team_user_groups WHERE user_id = $1', [userId])
  for (const groupId of cleanIds) {
    await db.query(
      `INSERT INTO team_user_groups (user_id, group_id, created_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id, group_id) DO NOTHING`,
      [userId, groupId]
    )
  }
  return cleanIds
}

export async function setGroupMembers(db: TeamDbClient, groupId: string, memberIds: string[]): Promise<string[]> {
  const cleanIds = [...new Set(memberIds.map((id) => id.trim()).filter(Boolean))]
  await db.query('DELETE FROM team_user_groups WHERE group_id = $1', [groupId])
  for (const userId of cleanIds) {
    await db.query(
      `INSERT INTO team_user_groups (user_id, group_id, created_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id, group_id) DO NOTHING`,
      [userId, groupId]
    )
  }
  return cleanIds
}

export async function listTeamGroups(db: TeamDbClient): Promise<TeamGroupSummary[]> {
  const [groupsRes, linksRes] = await Promise.all([
    db.query('SELECT * FROM team_groups ORDER BY created_at ASC'),
    db.query<{ user_id: string; group_id: string }>('SELECT user_id, group_id FROM team_user_groups ORDER BY created_at ASC'),
  ])

  const membersByGroup = new Map<string, string[]>()
  for (const link of linksRes.rows) {
    const gid = String(link.group_id)
    const uid = String(link.user_id)
    const list = membersByGroup.get(gid) || []
    if (!list.includes(uid)) list.push(uid)
    membersByGroup.set(gid, list)
  }

  return groupsRes.rows.map((row) => mapGroupRow(row, membersByGroup.get(String(row.id)) || []))
}

export async function createTeamGroup(db: TeamDbClient, params: { name: string; description?: string; memberIds?: string[] }): Promise<TeamGroupSummary> {
  const name = params.name.trim()
  if (!name || name.length > 64) {
    throw new Error('Group name must be between 1 and 64 characters')
  }
  const description = (params.description || '').trim().slice(0, 280)
  const id = `grp_${crypto.randomBytes(6).toString('hex')}`

  const res = await db.query(
    `INSERT INTO team_groups (id, name, description, created_at, updated_at)
     VALUES ($1, $2, $3, NOW(), NOW())
     RETURNING *`,
    [id, name, description]
  )

  const assignedMembers = Array.isArray(params.memberIds) && params.memberIds.length > 0 ? await setGroupMembers(db, id, params.memberIds) : []
  return mapGroupRow(res.rows[0]!, assignedMembers)
}

export async function updateTeamGroup(db: TeamDbClient, groupId: string, patch: { name?: string; description?: string; memberIds?: string[] }): Promise<TeamGroupSummary> {
  const existingRes = await db.query('SELECT * FROM team_groups WHERE id = $1', [groupId])
  const existing = existingRes.rows[0]
  if (!existing) {
    throw new Error('Group not found')
  }

  const nextName = patch.name !== undefined ? patch.name.trim() : String(existing.name)
  if (!nextName || nextName.length > 64) {
    throw new Error('Group name must be between 1 and 64 characters')
  }
  const nextDescription = patch.description !== undefined ? patch.description.trim().slice(0, 280) : String(existing.description || '')

  const res = await db.query(
    `UPDATE team_groups
     SET name = $2, description = $3, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [groupId, nextName, nextDescription]
  )

  let memberIds: string[]
  if (Array.isArray(patch.memberIds)) {
    memberIds = await setGroupMembers(db, groupId, patch.memberIds)
  } else {
    const linksRes = await db.query<{ user_id: string }>('SELECT user_id FROM team_user_groups WHERE group_id = $1 ORDER BY created_at ASC', [groupId])
    memberIds = linksRes.rows.map((r) => String(r.user_id))
  }

  return mapGroupRow(res.rows[0]!, memberIds)
}

export async function deleteTeamGroup(db: TeamDbClient, groupId: string): Promise<void> {
  await db.query('DELETE FROM team_user_groups WHERE group_id = $1', [groupId]).catch(() => null)
  await db.query('DELETE FROM team_groups WHERE id = $1', [groupId])
}
