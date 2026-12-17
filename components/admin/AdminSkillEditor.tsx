'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuArrowLeft, LuCheck, LuClock, LuFolderOpen, LuFolderTree, LuGithub, LuPlus, LuRefreshCw, LuSave, LuTrash2, LuX } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { SkillMarkdownComposer } from '@/components/git/agent/settings/SkillMarkdownComposer'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Form, FormActions, FormField, FormSection, PasswordInput, Select, type SelectOption, SwitchToggle, TextInput } from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import { useModeHref } from '@/lib/git/driver'
import { parseSkillMarkdown } from '@/lib/skills/parser'
import { discoverSkillsFromGitHub, fetchSkillFromGitHub } from '@/lib/skills/providers/github-provider'
import type { TeamGroupSummary, TeamSkillEntry } from '@/lib/team/types'
import { cn } from '@/lib/utils'

interface Props {
  skillId: string
}

export function AdminSkillEditor({ skillId }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const isNew = skillId === 'new'

  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<'local' | 'github'>('local')

  const [groups, setGroups] = useState<TeamGroupSummary[]>([])
  const [skill, setSkill] = useState<TeamSkillEntry | null>(null)

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [groupIds, setGroupIds] = useState<string[]>([])

  // GitHub import & sync state
  const [ghRepo, setGhRepo] = useState('')
  const [ghBranch, setGhBranch] = useState('main')
  const [ghDirectory, setGhDirectory] = useState('')
  const [ghToken, setGhToken] = useState('')
  const [ghFetching, setGhFetching] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)

  const loadData = useCallback(async () => {
    setNotFound(false)
    setLoading(true)
    try {
      const [groupsRes, skillsRes] = await Promise.all([
        fetch('/api/team/proxy/admin/groups').catch(() => null),
        isNew ? Promise.resolve(null) : fetch('/api/team/proxy/admin/skills'),
      ])
      const groupsBody = (await groupsRes?.json().catch(() => null)) as { ok?: boolean; data?: { groups?: TeamGroupSummary[] } } | null
      if (groupsBody?.ok && Array.isArray(groupsBody.data?.groups)) {
        setGroups(groupsBody.data.groups)
      }

      if (!isNew && skillsRes) {
        const skillsBody = (await skillsRes.json().catch(() => null)) as { ok?: boolean; data?: { skills?: TeamSkillEntry[] } } | null
        const found = (skillsBody?.data?.skills || []).find((s) => s.id === skillId)
        if (!found) {
          setNotFound(true)
          return
        }
        setSkill(found)
        setName(found.name)
        setDescription(found.description || '')
        setContent(found.content || '')
        setEnabled(found.enabled)
        setGroupIds(Array.isArray(found.groupIds) ? found.groupIds : [])
      }
    } finally {
      setLoading(false)
    }
  }, [isNew, skillId])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const unselectedGroupOptions: SelectOption[] = useMemo(() => groups.filter((g) => !groupIds.includes(g.id)).map((g) => ({ value: g.id, label: g.name })), [groupIds, groups])
  const selectedGroups = useMemo(() => groupIds.map((gid) => groupById.get(gid)).filter((g): g is TeamGroupSummary => Boolean(g)), [groupById, groupIds])

  const syncLocalClientSnapshot = async () => {
    await fetch('/api/team/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync' }),
    }).catch(() => null)
    dispatchTeamBindingUpdated()
  }

  const handleBack = () => {
    router.replace(modeHref('/settings/skills'))
  }

  const handleImportedFile = (text: string, fileName: string) => {
    const parsed = parseSkillMarkdown(text)
    setContent(text)
    if (parsed.name && !name) setName(parsed.name)
    if (parsed.description && !description) setDescription(parsed.description)
    notify.success(t('gitAgent.skillParsed', { name: fileName }) || `Parsed ${fileName}`)
  }

  const handleSaveSkill = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving || !content.trim()) {
      if (!content.trim()) notify.error(t('gitAgent.skillContentRequired') || 'Please enter SKILL.md content')
      return
    }
    setSaving(true)
    try {
      const parsed = parseSkillMarkdown(content)
      const finalName = name.trim() || parsed.name || 'Team Skill'
      const finalDesc = description.trim() || parsed.description || ''

      const payload: Partial<TeamSkillEntry> = isNew
        ? {
            name: finalName,
            description: finalDesc,
            content,
            enabled: true,
            groupIds,
            sourceType: 'local',
          }
        : {
            id: skillId,
            name: parsed.name || name.trim() || skill?.name || 'Team Skill',
            description: parsed.description || description.trim() || skill?.description || '',
            content,
            enabled,
            groupIds,
            sourceType: skill?.sourceType || 'local',
            sourceUri: skill?.sourceUri,
            sourceBranch: skill?.sourceBranch,
            sourceDirectory: skill?.sourceDirectory,
          }

      const res = await fetch('/api/team/proxy/admin/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.teamAdminSkillSavedToast'))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleImportGitHub = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ghRepo.trim() || ghFetching) return
    setGhFetching(true)
    try {
      const discovered = await discoverSkillsFromGitHub({
        repo: ghRepo.trim(),
        branch: ghBranch.trim() || 'main',
        directory: ghDirectory.trim() || undefined,
        token: ghToken.trim() || undefined,
      })
      if (discovered.length === 0) {
        notify.warning(t('gitAgent.skillNoneFound') || 'No SKILL.md found')
        return
      }
      const res = await fetch('/api/team/proxy/admin/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skills: discovered.map((item) => ({
            id: item.id,
            name: item.name,
            description: item.description,
            content: item.content,
            enabled: true,
            groupIds,
            sourceType: 'github',
            sourceUri: item.source.uri,
            sourceBranch: item.source.branch,
            sourceDirectory: item.source.directory,
          })),
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      await syncLocalClientSnapshot()
      notify.success(t('gitAgent.teamAdminSkillImportedToast', { count: String(discovered.length) }))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setGhFetching(false)
    }
  }

  const handleCheckGitHubUpdate = async () => {
    if (!skill?.sourceUri || skill.sourceType !== 'github' || isUpdating) return
    setIsUpdating(true)
    try {
      const latest = await fetchSkillFromGitHub({
        repo: skill.sourceUri,
        branch: skill.sourceBranch || 'main',
        directory: skill.sourceDirectory,
      })
      if (latest.content.trim() === content.trim()) {
        notify.info(t('gitAgent.teamAdminSkillUpToDateToast'))
        return
      }
      setContent(latest.content)
      if (latest.name) setName(latest.name)
      if (latest.description) setDescription(latest.description)
      notify.success(t('gitAgent.teamAdminSkillUpdatedToast'))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setIsUpdating(false)
    }
  }

  const handleDelete = () => {
    if (isNew || !skill) return
    const performDelete = async () => {
      const res = await fetch(`/api/team/proxy/admin/skills?id=${encodeURIComponent(skillId)}`, { method: 'DELETE' })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) {
        notify.error(body?.error || `HTTP ${res.status}`)
        return
      }
      await syncLocalClientSnapshot()
      handleBack()
    }

    if (!confirm) {
      void performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.teamAdminSkillDeleteConfirmTitle', { name: skill.name }),
      description: t('gitAgent.teamAdminSkillDeleteConfirmDesc'),
      confirmLabel: t('common.remove'),
      confirmVariant: 'fail',
      onConfirm: performDelete,
    })
  }

  const renderGroupScopeField = () => (
    <FormField
      layout="horizontal"
      align={selectedGroups.length > 0 ? 'start' : 'center'}
      label={t('gitAgent.teamAdminSkillFieldGroups')}
      description={t('gitAgent.teamAdminSkillFieldGroupsDesc')}
    >
      {groups.length === 0 ? (
        <div className="rounded-md border border-dashed border-line bg-paper-2 px-3 py-2 text-xs text-ink-soft">{t('gitAgent.teamAdminSkillScopeAllBadge')}</div>
      ) : (
        <div className="flex flex-col gap-2">
          <Select
            value=""
            options={unselectedGroupOptions}
            disabled={unselectedGroupOptions.length === 0}
            placeholder={t('gitAgent.teamAdminSkillAddGroupPlaceholder')}
            onChange={(gid) => {
              if (gid && !groupIds.includes(gid)) setGroupIds((prev) => [...prev, gid])
            }}
            aria-label={t('gitAgent.teamAdminSkillFieldGroups')}
          />
          {selectedGroups.length > 0 ? (
            <ul className="divide-y divide-line overflow-hidden rounded-md border border-line bg-panel-2/30">
              {selectedGroups.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-ink">
                    <LuFolderTree className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                    <span className="truncate font-medium">{g.name}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setGroupIds((prev) => prev.filter((id) => id !== g.id))}
                    className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-fail"
                    aria-label={`${t('common.remove')} ${g.name}`}
                  >
                    <LuX className="size-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </FormField>
  )

  if (loading) {
    return <div className="rounded-lg border border-line bg-panel p-5 text-xs text-ink-soft">{t('common.loading') || '…'}</div>
  }

  if (notFound) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminNavSkills')} description={t('gitAgent.teamAdminSkillNotFoundDesc')}>
        <FormActions>
          <Button type="button" onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
        </FormActions>
      </SettingsSectionCard>
    )
  }

  if (isNew) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminSkillNewTitle')} description={t('gitAgent.teamAdminSkillNewDesc')}>
        <div className="flex items-center gap-2 border-b border-line pb-2.5">
          <Button variant={activeTab === 'local' ? 'accent' : 'default'} size="sm" type="button" onClick={() => setActiveTab('local')}>
            <LuFolderOpen className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminSkillTabLocal')}</span>
          </Button>
          <Button variant={activeTab === 'github' ? 'accent' : 'default'} size="sm" type="button" onClick={() => setActiveTab('github')}>
            <LuGithub className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminSkillTabGitHub')}</span>
          </Button>
        </div>

        {activeTab === 'local' ? (
          <Form layout="horizontal" onSubmit={(e) => void handleSaveSkill(e)}>
            <FormSection divided>
              <FormField layout="horizontal" label={t('gitAgent.teamAdminSkillFieldName')} description={t('gitAgent.teamAdminSkillFieldNameDesc')}>
                <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t('gitAgent.teamAdminSkillFieldNamePlaceholder')} />
              </FormField>

              <FormField layout="horizontal" label={t('gitAgent.teamAdminSkillFieldDesc')} description={t('gitAgent.teamAdminSkillFieldDescSub')}>
                <TextInput value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('gitAgent.teamAdminSkillFieldDescPlaceholder')} />
              </FormField>

              {renderGroupScopeField()}
            </FormSection>

            <div className="pt-2">
              <SkillMarkdownComposer
                id="new-team-skill-composer"
                value={content}
                onChange={setContent}
                onImportFile={handleImportedFile}
                importLabel={t('gitAgent.teamAdminSkillChooseFileBtn')}
                importTooltip={t('gitAgent.teamAdminSkillQuickLoadTitle')}
                height={300}
                placeholder={`---\nname: team-sop\ndescription: Standard team workflow\n---\n\n# Steps\n1. Check requirements.\n2. Verify tests.`}
              />
            </div>

            <FormActions className="mt-3">
              <Button type="button" disabled={saving} onClick={handleBack}>
                <LuArrowLeft className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamAdminBackToList')}</span>
              </Button>
              <Button variant="accent" type="submit" loading={saving} disabled={!content.trim()}>
                <LuPlus className="size-3.5" aria-hidden="true" />
                <span>{t('common.save')}</span>
              </Button>
            </FormActions>
          </Form>
        ) : (
          <Form layout="horizontal" onSubmit={(e) => void handleImportGitHub(e)}>
            <FormSection divided>
              <FormField layout="horizontal" required label={t('gitAgent.teamAdminSkillFieldGhRepo')} description={t('gitAgent.teamAdminSkillFieldGhRepoDesc')}>
                <TextInput value={ghRepo} onChange={(e) => setGhRepo(e.target.value)} placeholder={t('gitAgent.teamAdminSkillFieldGhRepoPlaceholder')} className="font-mono" />
              </FormField>

              <FormField layout="horizontal" label={t('gitAgent.teamAdminSkillFieldGhBranch')} description={t('gitAgent.teamAdminSkillFieldGhBranchDesc')}>
                <TextInput value={ghBranch} onChange={(e) => setGhBranch(e.target.value)} placeholder="main" className="font-mono" />
              </FormField>

              <FormField layout="horizontal" label={t('gitAgent.teamAdminSkillFieldGhDir')} description={t('gitAgent.teamAdminSkillFieldGhDirDesc')}>
                <TextInput
                  value={ghDirectory}
                  onChange={(e) => setGhDirectory(e.target.value)}
                  placeholder={t('gitAgent.teamAdminSkillFieldGhDirPlaceholder')}
                  className="font-mono"
                />
              </FormField>

              <FormField layout="horizontal" label={t('gitAgent.teamAdminSkillFieldGhToken')} description={t('gitAgent.teamAdminSkillFieldGhTokenDesc')}>
                <PasswordInput value={ghToken} onChange={(e) => setGhToken(e.target.value)} disabled={ghFetching} placeholder="ghp_xxxxxxxxxxxx" className="font-mono" />
              </FormField>

              {renderGroupScopeField()}
            </FormSection>

            <FormActions>
              <Button type="button" disabled={ghFetching} onClick={handleBack}>
                <LuArrowLeft className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamAdminBackToList')}</span>
              </Button>
              <Button variant="accent" type="submit" loading={ghFetching} disabled={!ghRepo.trim()}>
                <LuCheck className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.teamAdminSkillImportBtn')}</span>
              </Button>
            </FormActions>
          </Form>
        )}
      </SettingsSectionCard>
    )
  }

  const isGitHub = skill?.sourceType === 'github'

  return (
    <SettingsSectionCard
      title={
        <div className="flex flex-wrap items-center gap-2">
          <span>{skill?.name}</span>
          <Badge tone={isGitHub ? 'accent' : 'neutral'} size="mini" dot={false}>
            {isGitHub ? 'GitHub' : t('gitAgent.skillsBadgeLocal') || 'Local'}
          </Badge>
        </div>
      }
      description={skill?.description || t('gitAgent.teamAdminSkillEditDesc')}
      titleAction={
        <SwitchToggle
          checked={enabled}
          size="sm"
          onCheckedChange={setEnabled}
          aria-label={t('gitAgent.teamAdminSkillToggleAria', { name: skill?.name || '' }) || `Toggle ${skill?.name}`}
        />
      }
    >
      <Form layout="horizontal" onSubmit={(e) => void handleSaveSkill(e)}>
        <FormSection divided>{renderGroupScopeField()}</FormSection>

        <div className="pt-2">
          <SkillMarkdownComposer
            key={skill?.id}
            id="team-skill-detail-composer"
            value={content}
            onChange={setContent}
            height={360}
            headerActions={
              isGitHub ? (
                <>
                  <span className="mx-0.5 h-3.5 w-px bg-line/80" aria-hidden="true" />
                  <Button type="button" variant="plain" size="mini" disabled={isUpdating} loading={isUpdating} onClick={() => void handleCheckGitHubUpdate()}>
                    <LuRefreshCw className={cn('size-3.5', isUpdating && 'animate-spin')} aria-hidden="true" />
                    <span>{t('gitAgent.teamAdminSkillCheckUpdateBtn')}</span>
                  </Button>
                </>
              ) : undefined
            }
          />
        </div>

        {(skill?.sourceUri || skill?.updatedAt) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-[11px] text-ink-soft">
            {skill?.sourceUri ? (
              <span className="inline-flex items-center gap-1 font-mono">
                <LuGithub className="size-3 shrink-0" aria-hidden="true" />
                <span>
                  {skill.sourceUri}
                  {skill.sourceBranch ? ` (${skill.sourceBranch})` : ''}
                </span>
              </span>
            ) : null}
            {skill?.updatedAt ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <LuClock className="size-3 shrink-0" aria-hidden="true" />
                <span>{new Date(skill.updatedAt).toLocaleString()}</span>
              </span>
            ) : null}
          </div>
        )}

        <FormActions className="mt-3">
          <Button type="button" disabled={saving} onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline-fail" type="button" disabled={saving} onClick={handleDelete}>
              <LuTrash2 className="size-3.5" aria-hidden="true" />
              <span>{t('common.remove')}</span>
            </Button>
            <Button variant="accent" type="submit" loading={saving} disabled={!content.trim()}>
              <LuSave className="size-3.5" aria-hidden="true" />
              <span>{t('common.save')}</span>
            </Button>
          </div>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
