'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuBoxes, LuPencil, LuPlus, LuSave, LuTrash2, LuX } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, FormField, FormSection, Select, TextInput, Tooltip } from '@/components/sk'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamGroupSummary, TeamWorkspaceCatalog, TeamWorkspaceRepoEntry } from '@/lib/team/types'

interface DraftWorkspace {
  id?: string
  name: string
  description: string
  groupId: string
  repos: TeamWorkspaceRepoEntry[]
}

const EMPTY_REPO: TeamWorkspaceRepoEntry = { remoteUrl: '', defaultBranch: 'main', roleTag: '' }

export function AdminWorkspacesPanel() {
  const t = useT()
  const notify = useNotification()
  const [workspaces, setWorkspaces] = useState<TeamWorkspaceCatalog[]>([])
  const [groups, setGroups] = useState<TeamGroupSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<DraftWorkspace | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [wsRes, grpRes] = await Promise.all([fetchTeamProxy('/api/team/proxy/admin/workspaces'), fetchTeamProxy('/api/team/proxy/admin/groups').catch(() => null)])
      const wsBody = (await wsRes.json().catch(() => null)) as { ok?: boolean; data?: { workspaces?: TeamWorkspaceCatalog[] } } | null
      if (wsBody?.ok && Array.isArray(wsBody.data?.workspaces)) {
        setWorkspaces(wsBody.data.workspaces)
      }
      const grpBody = (await grpRes?.json().catch(() => null)) as { ok?: boolean; data?: TeamGroupSummary[] } | null
      if (grpBody?.ok && Array.isArray(grpBody.data)) {
        setGroups(grpBody.data)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const groupOptions = useMemo(() => [{ value: '__all__', label: t('gitAgent.teamAdminSkillScopeAllBadge') }, ...groups.map((g) => ({ value: g.id, label: g.name }))], [groups, t])
  const groupNameById = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])

  const openNewDraft = () => {
    setDraft({ name: '', description: '', groupId: '__all__', repos: [{ ...EMPTY_REPO }] })
  }

  const openEditDraft = (ws: TeamWorkspaceCatalog) => {
    setDraft({
      id: ws.id,
      name: ws.name,
      description: ws.description || '',
      groupId: ws.groupIds?.[0] || '__all__',
      repos: ws.repos.length > 0 ? ws.repos.map((r) => ({ ...r })) : [{ ...EMPTY_REPO }],
    })
  }

  const handleSave = async () => {
    if (!draft || saving) return
    const cleanRepos = draft.repos
      .map((r) => ({
        remoteUrl: r.remoteUrl.trim(),
        defaultBranch: r.defaultBranch.trim() || 'main',
        ...(r.roleTag?.trim() ? { roleTag: r.roleTag.trim() } : {}),
      }))
      .filter((r) => r.remoteUrl.length > 0)
    setSaving(true)
    try {
      const res = await fetchTeamProxy('/api/team/proxy/admin/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(draft.id ? { id: draft.id } : {}),
          name: draft.name.trim(),
          description: draft.description.trim(),
          groupIds: draft.groupId && draft.groupId !== '__all__' ? [draft.groupId] : [],
          repos: cleanRepos,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { workspaces?: TeamWorkspaceCatalog[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      if (Array.isArray(body.data?.workspaces)) setWorkspaces(body.data.workspaces)
      setDraft(null)
      notify.success(t('gitAgent.teamAdminWorkspaceSavedToast'))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (saving) return
    setSaving(true)
    try {
      const res = await fetchTeamProxy(`/api/team/proxy/admin/workspaces?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { workspaces?: TeamWorkspaceCatalog[] } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      if (Array.isArray(body.data?.workspaces)) setWorkspaces(body.data.workspaces)
      notify.success(t('gitAgent.teamAdminWorkspaceDeletedToast'))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={t('gitAgent.teamAdminNavWorkspaces')}
        description={t('gitAgent.teamAdminWorkspacesDesc')}
        titleAction={
          !draft ? (
            <Button variant="accent" size="sm" type="button" data-testid="admin-workspace-add-btn" onClick={openNewDraft}>
              <LuPlus className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.teamAdminWorkspaceAddBtn')}</span>
            </Button>
          ) : null
        }
      >
        {draft ? (
          <FormSection divided>
            <FormField layout="horizontal" controlWidth="wide" label={t('gitAgent.teamAdminWorkspaceNameLabel')}>
              <TextInput
                data-testid="admin-workspace-name-input"
                value={draft.name}
                placeholder={t('gitAgent.teamAdminWorkspaceNamePlaceholder')}
                onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
              />
            </FormField>
            <FormField layout="horizontal" controlWidth="wide" label={t('gitAgent.teamAdminWorkspaceDescLabel')}>
              <TextInput
                value={draft.description}
                placeholder={t('gitAgent.teamAdminWorkspaceDescPlaceholder')}
                onChange={(e) => setDraft((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
              />
            </FormField>
            <FormField layout="horizontal" controlWidth="wide" label={t('gitAgent.teamAdminWorkspaceGroupLabel')}>
              <Select value={draft.groupId} options={groupOptions} onChange={(val) => setDraft((prev) => (prev ? { ...prev, groupId: val } : prev))} />
            </FormField>
            <FormField label={t('gitAgent.teamAdminWorkspaceReposLabel')} description={t('gitAgent.teamAdminWorkspaceReposDesc')}>
              <div className="flex flex-col gap-2">
                {draft.repos.map((repo, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_7rem_7rem_auto]">
                    <TextInput
                      data-testid={`admin-workspace-repo-url-${idx}`}
                      value={repo.remoteUrl}
                      placeholder={t('gitAgent.teamAdminWorkspaceRepoUrlPlaceholder')}
                      onChange={(e) =>
                        setDraft((prev) => (prev ? { ...prev, repos: prev.repos.map((item, i) => (i === idx ? { ...item, remoteUrl: e.target.value } : item)) } : prev))
                      }
                    />
                    <TextInput
                      value={repo.defaultBranch}
                      placeholder={t('gitAgent.teamAdminWorkspaceRepoBranchPlaceholder')}
                      onChange={(e) =>
                        setDraft((prev) => (prev ? { ...prev, repos: prev.repos.map((item, i) => (i === idx ? { ...item, defaultBranch: e.target.value } : item)) } : prev))
                      }
                    />
                    <TextInput
                      value={repo.roleTag || ''}
                      placeholder={t('gitAgent.teamAdminWorkspaceRepoRolePlaceholder')}
                      onChange={(e) =>
                        setDraft((prev) => (prev ? { ...prev, repos: prev.repos.map((item, i) => (i === idx ? { ...item, roleTag: e.target.value } : item)) } : prev))
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      disabled={draft.repos.length <= 1}
                      aria-label={t('common.remove')}
                      onClick={() => setDraft((prev) => (prev ? { ...prev, repos: prev.repos.filter((_, i) => i !== idx) } : prev))}
                    >
                      <LuTrash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <div className="flex items-center justify-between pt-1">
                  <Button variant="default" size="xs" type="button" onClick={() => setDraft((prev) => (prev ? { ...prev, repos: [...prev.repos, { ...EMPTY_REPO }] } : prev))}>
                    <LuPlus className="size-3" aria-hidden="true" />
                    <span>{t('gitAgent.teamAdminWorkspaceAddRepoBtn')}</span>
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" type="button" onClick={() => setDraft(null)}>
                      <LuX className="size-3.5" aria-hidden="true" />
                      <span>{t('gitAgent.teamAdminWorkspaceCancelBtn')}</span>
                    </Button>
                    <Button
                      variant="accent"
                      size="sm"
                      type="button"
                      data-testid="admin-workspace-save-btn"
                      loading={saving}
                      disabled={!draft.name.trim()}
                      onClick={() => void handleSave()}
                    >
                      <LuSave className="size-3.5" aria-hidden="true" />
                      <span>{t('gitAgent.teamAdminWorkspaceSaveBtn')}</span>
                    </Button>
                  </div>
                </div>
              </div>
            </FormField>
          </FormSection>
        ) : !loading && workspaces.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line bg-paper-2 p-5 text-center">
            <LuBoxes className="mb-1.5 size-6 text-ink-soft/40" aria-hidden="true" />
            <div className="text-xs font-semibold text-ink">{t('gitAgent.teamAdminWorkspacesEmptyTitle')}</div>
            <p className="mt-0.5 max-w-sm text-[11px] text-ink-soft">{t('gitAgent.teamAdminWorkspacesEmptyDesc')}</p>
          </div>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
            {workspaces.map((ws) => (
              <div key={ws.id} data-testid={`admin-workspace-row-${ws.id}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-ink">{ws.name}</span>
                    <Badge tone="neutral" size="mini" dot={false}>
                      {t('gitAgent.teamAdminWorkspaceRepoCountBadge').replace('{count}', String(ws.repos.length))}
                    </Badge>
                    <Badge tone={ws.groupIds.length > 0 ? 'accent' : 'neutral'} size="mini" dot={false}>
                      {ws.groupIds.length > 0 ? ws.groupIds.map((gid) => groupNameById.get(gid) || gid).join(', ') : t('gitAgent.teamAdminSkillScopeAllBadge')}
                    </Badge>
                  </div>
                  {ws.description ? <p className="m-0 mt-0.5 truncate text-[11px] text-ink-soft">{ws.description}</p> : null}
                </div>
                <div className="flex items-center gap-1">
                  <Tooltip content={t('gitAgent.teamAdminWorkspaceEditTitle')} placement="top">
                    <Button variant="ghost" size="icon" type="button" aria-label={t('gitAgent.teamAdminWorkspaceEditTitle')} onClick={() => openEditDraft(ws)}>
                      <LuPencil className="size-3.5" aria-hidden="true" />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('common.remove')} placement="top">
                    <Button variant="ghost" size="icon" type="button" aria-label={t('common.remove')} disabled={saving} onClick={() => void handleDelete(ws.id)}>
                      <LuTrash2 className="size-3.5 text-fail" aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsSectionCard>
    </div>
  )
}
