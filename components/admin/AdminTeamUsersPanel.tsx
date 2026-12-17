'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuPlus, LuTrash2, LuUserCheck, LuUserX } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Select } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import type { AuthRole } from '@/lib/auth/types'
import type { TeamUserSummary } from '@/lib/team/types'
import { cn } from '@/lib/utils'

export function AdminTeamUsersPanel({ currentUserId }: { currentUserId?: string }) {
  const t = useT()
  const notify = useNotification()
  const [users, setUsers] = useState<TeamUserSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AuthRole>('developer')
  const [busy, setBusy] = useState(false)

  const loadUsers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/team/proxy/admin/users')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { users?: TeamUserSummary[] } } | null
      if (body?.ok && Array.isArray(body.data?.users)) {
        setUsers(body.data.users)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password || busy) return
    setBusy(true)
    try {
      const res = await fetch('/api/team/proxy/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), displayName: displayName.trim() || username.trim(), password, role }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      setUsername('')
      setDisplayName('')
      setPassword('')
      setRole('developer')
      await loadUsers()
      notify.success(t('gitAgent.teamAdminSavedUserToast') || 'Created team member')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePatchUser = async (id: string, patch: { role?: AuthRole; disabled?: boolean }) => {
    const res = await fetch('/api/team/proxy/admin/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
    if (!res.ok || !body?.ok) {
      notify.error(body?.error || `HTTP ${res.status}`)
      return
    }
    await loadUsers()
  }

  const handleDeleteUser = async (id: string) => {
    const res = await fetch(`/api/team/proxy/admin/users?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (res.ok) await loadUsers()
  }

  const roleOptions: Array<{ value: AuthRole; label: string }> = [
    { value: 'admin', label: 'Admin' },
    { value: 'developer', label: 'Developer' },
    { value: 'viewer', label: 'Viewer (Read-Only)' },
  ]

  return (
    <SettingsSectionCard title="Team Server Members & RBAC" description="Manage member accounts, roles, and access status on the connected Team Server.">
      <div className="flex flex-col gap-3.5 text-xs">
        <form onSubmit={(e) => void handleAddUser(e)} className="grid grid-cols-1 gap-2 rounded-lg border border-line bg-panel p-3 sm:grid-cols-5">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username"
            className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display name"
            className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Initial password"
            className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs text-ink outline-none')}
          />
          <Select value={role} options={roleOptions} onChange={(v) => setRole(v as AuthRole)} />
          <Button variant="accent" size="sm" type="submit" disabled={busy || !username.trim() || !password}>
            <LuPlus className="size-3.5 mr-1" aria-hidden="true" />
            <span>Add Member</span>
          </Button>
        </form>

        {loading ? (
          <div className="py-4 text-center text-ink-soft">Loading team members…</div>
        ) : (
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
            {users.map((u) => {
              const isSelf = u.id === currentUserId
              return (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-ink">{u.displayName}</span>
                    <span className="font-mono text-ink-soft">@{u.username}</span>
                    <Badge tone={u.disabled ? 'warn' : u.role === 'admin' ? 'accent' : 'neutral'}>{u.disabled ? 'disabled' : u.role}</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select value={u.role} options={roleOptions} disabled={isSelf} onChange={(nextRole) => void handlePatchUser(u.id, { role: nextRole as AuthRole })} />
                    {!isSelf ? (
                      <>
                        <Button variant="neutral" size="xs" type="button" onClick={() => void handlePatchUser(u.id, { disabled: !u.disabled })}>
                          {u.disabled ? <LuUserCheck className="size-3 mr-1" /> : <LuUserX className="size-3 mr-1" />}
                          <span>{u.disabled ? 'Enable' : 'Disable'}</span>
                        </Button>
                        <Button variant="neutral" size="xs" type="button" onClick={() => void handleDeleteUser(u.id)}>
                          <LuTrash2 className="size-3 text-danger" />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </SettingsSectionCard>
  )
}
