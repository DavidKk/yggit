'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { LuArrowLeft, LuBookOpen, LuCheck, LuClock, LuFolderOpen, LuGithub, LuLock, LuPlus, LuRadar, LuRefreshCw, LuRotateCcw, LuSparkles, LuTrash2 } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Form, FormActions, FormField, PasswordInput, SwitchToggle, TextInput } from '@/components/sk'
import { useWorkdeskAgentTasks } from '@/components/workdesk/useWorkdeskAgentTasks'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { parseSkillMarkdown } from '@/lib/skills/parser'
import { PRESET_SKILL_BY_ID } from '@/lib/skills/presets'
import { checkAndUpdateGitHubSkill, discoverSkillsFromGitHub } from '@/lib/skills/providers/github-provider'
import { deleteSkill, isReadOnlySystemSkill, listSkills, resetPresetSkill, saveSkill, toggleSkill } from '@/lib/skills/storage'
import { isSkillAwarenessOptedIn, type SkillDescriptor } from '@/lib/skills/types'
import { cn } from '@/lib/utils'
import { findWorkdeskTaskForSkill } from '@/lib/workdesk/agent-tasks'

import { SettingsSectionCard } from './SettingsSectionCard'
import { SkillMarkdownComposer } from './SkillMarkdownComposer'

interface SkillEditorProps {
  skillId: string
}

export function SkillEditor({ skillId }: SkillEditorProps) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const { agentTasks, updateTask, deleteTask } = useWorkdeskAgentTasks()

  const isNew = skillId === 'new'
  const [activeTab, setActiveTab] = useState<'local' | 'github'>('local')

  // Existing skill state
  const [skill, setSkill] = useState<SkillDescriptor | null>(null)
  const [loading, setLoading] = useState(!isNew)
  const [isUpdating, setIsUpdating] = useState(false)
  const [editedContent, setEditedContent] = useState('')
  const [awarenessOptIn, setAwarenessOptIn] = useState(false)

  const linkedWorkdeskTask = useMemo(() => (skill ? findWorkdeskTaskForSkill(skill, agentTasks) : undefined), [agentTasks, skill])

  // New Local Skill form
  const [localName, setLocalName] = useState('')
  const [localDesc, setLocalDesc] = useState('')
  const [localContent, setLocalContent] = useState('')
  const [localAwarenessEnabled, setLocalAwarenessEnabled] = useState(false)

  // New GitHub Skill form
  const [ghRepo, setGhRepo] = useState('')
  const [ghBranch, setGhBranch] = useState('main')
  const [ghDirectory, setGhDirectory] = useState('')
  const [ghToken, setGhToken] = useState('')
  const [ghFetching, setGhFetching] = useState(false)

  // Load existing skill
  useEffect(() => {
    if (isNew) return
    let active = true
    void (async () => {
      setLoading(true)
      const list = await listSkills()
      const found = list.find((s) => s.id === skillId)
      if (active) {
        if (found) {
          setSkill(found)
          setEditedContent(found.content || '')
          setAwarenessOptIn(isSkillAwarenessOptedIn(found))
        }
        setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [skillId, isNew])

  const handleBack = () => {
    router.replace(modeHref('/settings/skills'))
  }

  // Handle local file selection
  const handleLocalFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseSkillMarkdown(text)
      setLocalContent(text)
      if (parsed.name && !localName) setLocalName(parsed.name)
      if (parsed.description && !localDesc) setLocalDesc(parsed.description)
      notify.success(t('gitAgent.skillParsed', { name: file.name }) || `Parsed ${file.name}`)
    } catch {
      notify.error(t('gitAgent.skillReadFailed') || 'Failed to read SKILL.md file')
    }
  }

  // Save new local skill
  const handleSaveLocalSkill = async () => {
    if (!localContent.trim()) {
      notify.error(t('gitAgent.skillContentRequired') || 'Please enter SKILL.md content')
      return
    }
    const parsed = parseSkillMarkdown(localContent)
    const finalName = localName.trim() || parsed.name || 'Custom Skill'
    const finalDesc = localDesc.trim() || parsed.description || 'Custom workflow guide'
    const id = `skill-local-${Date.now()}`

    const now = Date.now()
    const newSkill: SkillDescriptor = {
      id,
      name: finalName,
      description: finalDesc,
      source: {
        type: 'local',
        uri: `local://${finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      },
      content: localContent,
      ...(parsed.triggers ? { triggers: parsed.triggers } : {}),
      ...(parsed.compactHint ? { compactHint: parsed.compactHint } : {}),
      awarenessEnabled: localAwarenessEnabled,
      enabled: true,
      trusted: true,
      createdAt: now,
      updatedAt: now,
    }

    await saveSkill(newSkill)
    notify.success(t('gitAgent.skillAdded', { name: finalName }) || `Added skill "${finalName}"`)
    router.replace(modeHref('/settings/skills'))
  }

  // Import GitHub skill
  const handleImportGitHubSkill = async () => {
    if (!ghRepo.trim()) {
      notify.error(t('gitAgent.skillRepoRequired') || 'Please enter GitHub repository path (e.g. owner/repo)')
      return
    }

    setGhFetching(true)
    try {
      const results = await discoverSkillsFromGitHub({
        repo: ghRepo.trim(),
        branch: ghBranch.trim() || 'main',
        directory: ghDirectory.trim() || undefined,
        token: ghToken.trim() || undefined,
      })

      if (results.length === 0) {
        notify.warning(t('gitAgent.skillNoneFound') || 'No valid SKILL.md file found in the specified path')
        return
      }

      for (const s of results) {
        await saveSkill(s)
      }
      notify.success(t('gitAgent.skillImported', { count: results.length }) || `Successfully imported ${results.length} GitHub skills`)
      router.replace(modeHref('/settings/skills'))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('gitAgent.skillImportFailed') || 'Failed to import skill from GitHub')
    } finally {
      setGhFetching(false)
    }
  }

  // Toggle existing skill status
  const isReadOnlySkill = isReadOnlySystemSkill(skill)

  const handleToggle = async () => {
    if (!skill || isReadOnlySkill) return
    await toggleSkill(skill.id, !skill.enabled)
    setSkill({ ...skill, enabled: !skill.enabled })
    notify.success(skill.enabled ? t('gitAgent.skillDisabled') || 'Skill disabled' : t('gitAgent.skillEnabled') || 'Skill enabled')
  }

  // Toggle proactive awareness opt-in (governs whether this Skill appears in Workdesk Watch Rules)
  const applyAwarenessOptIn = async (next: boolean) => {
    if (!skill) return
    const updated: SkillDescriptor = {
      ...skill,
      awarenessEnabled: next,
      updatedAt: Date.now(),
    }
    await saveSkill(updated)
    setSkill(updated)
    setAwarenessOptIn(next)
    notify.success(
      next
        ? t('workdesk.customTasks.skillAwarenessEnabledToast' as MessageKey) || 'Proactive awareness enabled'
        : t('workdesk.customTasks.skillAwarenessDisabledToast' as MessageKey) || 'Proactive awareness disabled'
    )
  }

  const handleToggleAwarenessOptIn = (next: boolean) => {
    if (!skill || isReadOnlySkill) return
    if (!next && linkedWorkdeskTask?.enabled) {
      confirm({
        title: t('workdesk.customTasks.skillAwarenessToggleLabel' as MessageKey) || 'Enable Proactive Awareness',
        description:
          t('workdesk.customTasks.skillAwarenessDisableImpactConfirm' as MessageKey, {
            title: linkedWorkdeskTask.title || skill.name,
          }) || `This Skill has an active Workdesk watch rule "${linkedWorkdeskTask.title || skill.name}". Turning off awareness will also disable it on Workdesk. Continue?`,
        confirmLabel: 'Confirm',
        onConfirm: async () => {
          await updateTask(linkedWorkdeskTask.id, { enabled: false })
          await applyAwarenessOptIn(false)
        },
      })
      return
    }
    void applyAwarenessOptIn(next)
  }

  // Check and sync GitHub updates
  const handleCheckUpdate = async () => {
    if (!skill || skill.source.type !== 'github') return
    setIsUpdating(true)
    try {
      const res = await checkAndUpdateGitHubSkill(skill)
      if (res.hasUpdate && res.updatedSkill) {
        await saveSkill(res.updatedSkill)
        setSkill(res.updatedSkill)
        setEditedContent(res.updatedSkill.content || '')
        notify.success(t('gitAgent.skillUpdated') || 'GitHub skill updated to latest version')
      } else {
        notify.info(t('gitAgent.skillUpToDate') || 'Current skill is already up to date')
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : t('gitAgent.skillUpdateFailed') || 'Failed to check for updates')
    } finally {
      setIsUpdating(false)
    }
  }

  // Save edits for custom or preset skill content
  const handleSaveContentEdit = async () => {
    if (!skill || isReadOnlySkill) return
    const parsed = parseSkillMarkdown(editedContent)
    const isPreset = Boolean(skill.presetId || skill.source.type === 'builtin')
    const presetKey = skill.presetId || skill.id
    const factoryPreset = isPreset ? PRESET_SKILL_BY_ID.get(presetKey) : undefined
    const isActuallyCustomized = isPreset ? editedContent.trim() !== (factoryPreset?.content || '').trim() : undefined
    const updated: SkillDescriptor = {
      ...skill,
      name: parsed.name || skill.name,
      description: parsed.description || skill.description,
      ...(parsed.triggers ? { triggers: parsed.triggers } : {}),
      ...(parsed.compactHint ? { compactHint: parsed.compactHint } : {}),
      ...(isPreset ? { presetId: presetKey, isCustomized: Boolean(isActuallyCustomized) } : {}),
      awarenessEnabled: awarenessOptIn,
      content: editedContent,
      updatedAt: Date.now(),
    }
    await saveSkill(updated)
    setSkill(updated)
    notify.success(t('gitAgent.skillSaved') || 'Skill content saved')
  }

  // Restore a customized preset Skill back to factory default content
  const handleResetPreset = () => {
    if (!skill || isReadOnlySkill) return
    confirm({
      title: t('gitAgent.skillResetPresetConfirmTitle') || 'Reset Preset Skill',
      description: t('gitAgent.skillResetPresetConfirmDesc') || 'Discard custom edits and restore this preset Skill to its default specification?',
      confirmLabel: t('gitAgent.skillResetPresetBtn') || 'Reset',
      onConfirm: async () => {
        const restored = await resetPresetSkill(skill.id)
        if (restored) {
          setSkill(restored)
          setEditedContent(restored.content || '')
          setAwarenessOptIn(isSkillAwarenessOptedIn(restored))
          notify.success(t('gitAgent.skillResetPresetSuccess') || 'Preset skill restored to default')
        }
      },
    })
  }

  // Delete skill (with explicit confirmation + cleanup when active on Workdesk)
  const handleDelete = () => {
    if (!skill || isReadOnlySkill) return
    const isActiveInWorkdesk = Boolean(linkedWorkdeskTask?.enabled)
    confirm({
      title: isActiveInWorkdesk ? t('workdesk.customTasks.deleteSkillImpactTitle' as MessageKey) || 'Skill Is Active on Workdesk' : 'Remove Skill',
      description: isActiveInWorkdesk
        ? t('workdesk.customTasks.deleteSkillImpactDesc' as MessageKey, {
            name: skill.name,
            task: linkedWorkdeskTask?.title || skill.name,
          }) || `Skill "${skill.name}" is currently enabled on Workdesk. Deleting it will remove that Workdesk task and its triggers. Continue?`
        : `Are you sure you want to remove skill "${skill.name}"? This action cannot be undone.`,
      confirmLabel: 'Remove',
      confirmVariant: 'fail',
      onConfirm: async () => {
        try {
          if (linkedWorkdeskTask) {
            await deleteTask(linkedWorkdeskTask.id).catch(() => {})
          }
          await deleteSkill(skill.id)
          notify.success(t('gitAgent.skillRemoved') || 'Skill removed')
          router.replace(modeHref('/settings/skills'))
        } catch (err) {
          notify.error(err instanceof Error ? err.message : 'Failed to remove skill')
          throw err
        }
      },
    })
  }

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-ink-soft">
        <LuRefreshCw className="size-4 animate-spin mr-2 text-accent" />
        <span>Loading skill configuration…</span>
      </div>
    )
  }

  if (!isNew && !skill) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center border border-dashed border-line rounded-lg bg-paper-2">
        <LuBookOpen className="size-8 text-ink-soft/40 mb-2" />
        <div className="text-xs font-semibold text-ink">Skill not found</div>
        <p className="text-[11px] text-ink-soft max-w-sm mt-1">This skill may have been removed or the ID does not exist.</p>
        <Button variant="default" onClick={handleBack} className="mt-3" data-testid="skill-detail-back-to-list-btn">
          <LuArrowLeft className="size-3.5 mr-1" aria-hidden="true" />
          <span>{t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}</span>
        </Button>
      </div>
    )
  }

  // 1. New Skill Subpage
  if (isNew) {
    return (
      <div className="flex flex-col gap-3">
        <SettingsSectionCard
          title={
            <div className="flex items-center gap-2">
              <LuSparkles className="size-4 text-accent" />
              <span>New Agent Skill</span>
            </div>
          }
          description="Follows the open Agent Skills specification (SKILL.md). Import a local file or link a Skill from a GitHub repository."
        >
          {/* Source Switcher */}
          <div className="flex items-center gap-1 rounded-md border border-line bg-paper-2 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('local')}
              className={cn(
                'flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer',
                activeTab === 'local' ? 'bg-panel text-accent font-semibold shadow-xs' : 'text-ink-soft hover:text-ink'
              )}
            >
              <LuFolderOpen className="size-3.5" />
              <span>Import Local SKILL.md</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('github')}
              className={cn(
                'flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer',
                activeTab === 'github' ? 'bg-panel text-accent font-semibold shadow-xs' : 'text-ink-soft hover:text-ink'
              )}
            >
              <LuGithub className="size-3.5" />
              <span>Link GitHub Repository</span>
            </button>
          </div>

          {/* Local Tab Form */}
          {activeTab === 'local' && (
            <Form as="div" layout="vertical" className="pt-1">
              <div className="flex items-center justify-between p-3 rounded-lg bg-paper-2 border border-line">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold text-ink">Quick Load Local File</span>
                  <span className="text-[11px] text-ink-soft">Choose an existing SKILL.md file to auto-fill the form</span>
                </div>
                <input ref={fileInputRef} type="file" accept=".md,text/markdown" onChange={(e) => void handleLocalFileSelect(e)} className="hidden" />
                <Button variant="default" onClick={() => fileInputRef.current?.click()}>
                  <LuFolderOpen className="size-3.5 mr-1" />
                  <span>Choose File</span>
                </Button>
              </div>

              <FormField layout="vertical" label="Skill Name" optionalLabel="defaults to frontmatter metadata">
                <TextInput fullWidth placeholder="e.g. Go Concurrency Review" value={localName} onChange={(e) => setLocalName(e.target.value)} />
              </FormField>

              <FormField layout="vertical" label="Skill Description" optionalLabel="defaults to frontmatter metadata">
                <TextInput
                  fullWidth
                  placeholder="Briefly describe the tasks and domain expertise for this skill"
                  value={localDesc}
                  onChange={(e) => setLocalDesc(e.target.value)}
                />
              </FormField>

              <FormField layout="vertical" label="SKILL.md Specification & Instructions">
                <SkillMarkdownComposer
                  id="new-skill-markdown-composer"
                  value={localContent}
                  onChange={setLocalContent}
                  height={320}
                  placeholder={`---\nname: my-skill\ndescription: How agent solves specific problems\n---\n\n# Workflow Instructions\n1. Review diff impact.\n2. Verify concurrency safety.`}
                />
              </FormField>

              <FormField
                layout="horizontal"
                align="center"
                controlAlign="end"
                className="rounded-lg border border-line/60 bg-paper-2/60 px-3 py-2.5"
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <LuRadar className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span>{t('workdesk.customTasks.skillAwarenessToggleLabel' as MessageKey) || 'Enable Proactive Awareness'}</span>
                  </span>
                }
                description={t('workdesk.customTasks.skillAwarenessToggleDesc' as MessageKey)}
              >
                <SwitchToggle
                  checked={localAwarenessEnabled}
                  size="sm"
                  onCheckedChange={setLocalAwarenessEnabled}
                  aria-label={t('workdesk.customTasks.skillAwarenessToggleLabel' as MessageKey) || 'Enable Proactive Awareness'}
                  data-testid="new-skill-awareness-optin-toggle"
                />
              </FormField>

              <FormActions className="justify-between">
                <Button type="button" variant="default" onClick={handleBack} data-testid="skill-detail-back-to-list-btn">
                  <LuArrowLeft className="size-3.5 mr-1" aria-hidden="true" />
                  <span>{t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}</span>
                </Button>
                <Button variant="accent" onClick={() => void handleSaveLocalSkill()}>
                  <LuPlus className="size-3.5 mr-1" />
                  <span>Save</span>
                </Button>
              </FormActions>
            </Form>
          )}

          {/* GitHub Tab Form */}
          {activeTab === 'github' && (
            <Form as="div" layout="vertical" className="pt-1">
              <FormField layout="vertical" label="GitHub Repository Path (owner/repo)">
                <TextInput fullWidth placeholder="e.g. octocat/agent-skills" value={ghRepo} onChange={(e) => setGhRepo(e.target.value)} />
              </FormField>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField layout="vertical" label="Branch Name">
                  <TextInput fullWidth placeholder="main" value={ghBranch} onChange={(e) => setGhBranch(e.target.value)} />
                </FormField>
                <FormField layout="vertical" label="Skills Directory Path" optionalLabel="optional">
                  <TextInput fullWidth placeholder="Leave empty to recursively scan all SKILL.md files" value={ghDirectory} onChange={(e) => setGhDirectory(e.target.value)} />
                </FormField>
              </div>

              <FormField layout="vertical" label="Personal Access Token" optionalLabel="optional, required for private repos">
                <PasswordInput placeholder="ghp_xxxxxxxxxxxx" value={ghToken} disabled={ghFetching} onChange={(e) => setGhToken(e.target.value)} className="font-mono" />
              </FormField>

              <FormActions className="justify-between">
                <Button type="button" variant="default" disabled={ghFetching} onClick={handleBack} data-testid="skill-detail-back-to-list-btn">
                  <LuArrowLeft className="size-3.5 mr-1" aria-hidden="true" />
                  <span>{t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}</span>
                </Button>
                <Button variant="accent" loading={ghFetching} onClick={() => void handleImportGitHubSkill()}>
                  <LuCheck className="size-3.5 mr-1" />
                  <span>Import</span>
                </Button>
              </FormActions>
            </Form>
          )}
        </SettingsSectionCard>
      </div>
    )
  }

  // 2. Existing Skill Detail & Configuration Subpage (Unified Editable Model)
  const isPreset = Boolean(skill?.presetId || skill?.source.type === 'builtin')
  const isGitHub = skill?.source.type === 'github'
  const activeContent = editedContent

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={
          <div className="flex flex-wrap items-center gap-2">
            <span>{skill?.name}</span>
            {linkedWorkdeskTask?.enabled && skill ? (
              <Link href={withReturnTo(modeHref(`/settings/workdesk/${encodeURIComponent(skill.id)}`), modeHref(`/settings/skills/${encodeURIComponent(skill.id)}`))}>
                <Badge tone="accent" size="mini">
                  {t('workdesk.customTasks.workdeskActiveBadge' as MessageKey) || 'Active on Workdesk'}
                </Badge>
              </Link>
            ) : awarenessOptIn && skill ? (
              <Link href={withReturnTo(modeHref(`/settings/workdesk/${encodeURIComponent(skill.id)}`), modeHref(`/settings/skills/${encodeURIComponent(skill.id)}`))}>
                <Badge tone="accent" size="mini">
                  <LuRadar className="size-2.5 mr-0.5 inline-block" aria-hidden="true" />
                  <span>{t('workdesk.awareness.badgeAwareness' as MessageKey) || 'Awareness'}</span>
                </Badge>
              </Link>
            ) : (
              <Badge tone="neutral" size="mini">
                {t('workdesk.awareness.badgeStandardSkill' as MessageKey) || 'Chat Skill'}
              </Badge>
            )}
            <Badge tone={isPreset ? 'info' : isGitHub ? 'accent' : 'neutral'} size="mini">
              {isPreset ? t('gitAgent.skillsBadgePreset') || t('gitAgent.skillsBadgeBuiltin') || 'Preset' : isGitHub ? 'GitHub' : t('gitAgent.skillsBadgeLocal') || 'Local'}
            </Badge>
            {isReadOnlySkill && (
              <Badge tone="neutral" size="mini" dot={false}>
                <LuLock className="size-2.5 mr-0.5 inline-block" aria-hidden="true" />
                <span>{t('gitAgent.skillsBadgeReadOnly') || 'Read-only'}</span>
              </Badge>
            )}
            {isPreset && !isReadOnlySkill && skill?.isCustomized && (
              <Badge tone="neutral" size="mini">
                {t('gitAgent.skillsBadgeModified') || 'Modified'}
              </Badge>
            )}
          </div>
        }
        description={skill?.description}
        titleAction={
          <SwitchToggle
            checked={skill?.enabled ?? true}
            disabled={isReadOnlySkill}
            onCheckedChange={() => void handleToggle()}
            size="sm"
            tooltip={isReadOnlySkill ? t('gitAgent.skillsBadgeReadOnly') || 'Read-only' : skill?.enabled ? 'Disable skill' : 'Enable skill'}
            aria-label={`Toggle ${skill?.name}`}
          />
        }
      >
        <div className="flex flex-col gap-3">
          {isReadOnlySkill && (
            <div className="flex items-center gap-2 rounded-lg border border-info/30 bg-info/8 px-3 py-2 text-[11px] text-ink-soft" data-testid="skill-readonly-notice">
              <LuLock className="size-3.5 shrink-0 text-info" aria-hidden="true" />
              <span>{t('gitAgent.skillsReadOnlyNotice') || 'System built-in Skill governing how Agent creates and maintains Skills. View only.'}</span>
            </div>
          )}

          {/* Comment-style Markdown composer: compact Preview at rest, click anywhere to edit raw SKILL.md */}
          <SkillMarkdownComposer
            key={skill?.id}
            id="skill-detail-markdown-composer"
            value={activeContent}
            onChange={setEditedContent}
            readOnly={isReadOnlySkill}
            height={420}
            headerActions={
              isGitHub ? (
                <>
                  <span className="mx-0.5 h-3.5 w-px bg-line/80" aria-hidden="true" />
                  <Button
                    type="button"
                    variant="plain"
                    size="mini"
                    disabled={isUpdating}
                    loading={isUpdating}
                    onClick={() => void handleCheckUpdate()}
                    tooltip="Check and sync latest version from GitHub"
                    aria-label="Check for Updates"
                  >
                    <LuRefreshCw className={cn('size-3.5', isUpdating && 'animate-spin')} aria-hidden="true" />
                    <span>Check for Updates</span>
                  </Button>
                </>
              ) : undefined
            }
          />

          {/* Opt-in switch deciding whether this Skill appears in Workdesk Watch Rules */}
          {!isReadOnlySkill && (
            <FormField
              layout="horizontal"
              align="center"
              controlAlign="end"
              className="rounded-lg border border-line/60 bg-paper-2/60 px-3 py-2.5"
              label={
                <span className="inline-flex items-center gap-1.5">
                  <LuRadar className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span>{t('workdesk.customTasks.skillAwarenessToggleLabel' as MessageKey) || 'Enable Proactive Awareness'}</span>
                </span>
              }
              description={t('workdesk.customTasks.skillAwarenessToggleDesc' as MessageKey)}
            >
              <SwitchToggle
                checked={awarenessOptIn}
                size="sm"
                onCheckedChange={handleToggleAwarenessOptIn}
                aria-label={t('workdesk.customTasks.skillAwarenessToggleLabel' as MessageKey) || 'Enable Proactive Awareness'}
                data-testid="skill-awareness-optin-toggle"
              />
            </FormField>
          )}

          {/* Clean bottom footer for Source, UpdatedAt & custom skill actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 pt-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-soft">
              <span className="inline-flex items-center gap-1 font-mono">
                {isGitHub ? <LuGithub className="size-3 shrink-0" aria-hidden="true" /> : <LuFolderOpen className="size-3 shrink-0" aria-hidden="true" />}
                <span>Source: {skill?.source.uri}</span>
                {skill?.source.branch && <span className="text-ink-soft/70">({skill.source.branch})</span>}
                {skill?.commitSha && <span className="text-ink-soft/70">@{skill.commitSha.slice(0, 7)}</span>}
              </span>
              {skill?.updatedAt && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <LuClock className="size-3 shrink-0" aria-hidden="true" />
                  <span>Updated: {new Date(skill.updatedAt).toLocaleString()}</span>
                </span>
              )}
            </div>

            <div className="flex w-full flex-wrap items-center justify-between gap-2 pt-1">
              <Button type="button" variant="default" onClick={handleBack} data-testid="skill-detail-back-to-list-btn">
                <LuArrowLeft className="size-3.5 mr-1" aria-hidden="true" />
                <span>{t('workdesk.customTasks.backToListBtn' as MessageKey) || 'Back to List'}</span>
              </Button>
              {!isReadOnlySkill && (
                <div className="flex items-center gap-2">
                  {isPreset && skill?.isCustomized && (
                    <Button variant="default" onClick={handleResetPreset}>
                      <LuRotateCcw className="size-3.5 mr-1" />
                      <span>{t('gitAgent.skillResetPresetBtn') || 'Reset'}</span>
                    </Button>
                  )}
                  <Button variant="outline-fail" onClick={handleDelete}>
                    <LuTrash2 className="size-3.5 mr-1" />
                    <span>{t('gitAgent.modelDeleteBtn') || 'Delete'}</span>
                  </Button>
                  <Button variant="accent" onClick={() => void handleSaveContentEdit()}>
                    <LuCheck className="size-3.5 mr-1" />
                    <span>{t('common.save') || 'Save'}</span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </SettingsSectionCard>
    </div>
  )
}
