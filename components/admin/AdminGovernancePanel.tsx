'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { LuSave } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, FormField, FormSection, Select, SwitchToggle, TextInput } from '@/components/sk'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import type { MrCheckSeverity, MrCheckStage, MrCustomCheckRule } from '@/lib/git/mr-check-events'
import type { TeamGovernanceBundle, TeamGroupSummary } from '@/lib/team/types'

export function AdminGovernancePanel() {
  const t = useT()
  const notify = useNotification()
  const [bundle, setBundle] = useState<TeamGovernanceBundle>({
    teamName: '',
    lockPersonalModels: true,
    lockPersonalRules: true,
    mandatorySecretScan: true,
    mandatoryCaseCollisionGuard: true,
    teamSkills: [],
    mrCheckRules: [],
  })
  const [groups, setGroups] = useState<TeamGroupSummary[]>([])
  const [savingGov, setSavingGov] = useState(false)

  const loadGovernance = useCallback(async () => {
    const [govRes, grpRes] = await Promise.all([fetch('/api/team/proxy/admin/governance'), fetch('/api/team/proxy/admin/groups').catch(() => null)])
    const body = (await govRes.json().catch(() => null)) as { ok?: boolean; data?: TeamGovernanceBundle } | null
    if (body?.ok && body.data) {
      setBundle(body.data)
    }
    const grpBody = (await grpRes?.json().catch(() => null)) as { ok?: boolean; data?: TeamGroupSummary[] } | null
    if (grpBody?.ok && Array.isArray(grpBody.data)) {
      setGroups(grpBody.data)
    }
  }, [])

  useEffect(() => {
    void loadGovernance()
  }, [loadGovernance])

  const persistGovernance = async (nextBundle: TeamGovernanceBundle) => {
    if (savingGov) return
    setSavingGov(true)
    try {
      const res = await fetch('/api/team/proxy/admin/governance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextBundle),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: TeamGovernanceBundle } | null
      if (!res.ok || !body?.ok || !body.data) throw new Error(body?.error || `HTTP ${res.status}`)
      setBundle(body.data)
      await fetch('/api/team/client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync' }),
      }).catch(() => null)
      dispatchTeamBindingUpdated()
      notify.success(t('gitAgent.teamAdminSavedGovernanceToast'))
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingGov(false)
    }
  }

  const builtinPresets: MrCustomCheckRule[] = useMemo(
    () => [
      {
        id: 'team_rule_conventional_commit',
        name: t('gitAgent.teamAdminMrRulePresetConventional'),
        description: t('gitAgent.teamAdminMrRulePresetConventionalDesc'),
        enabled: false,
        stage: 'before_sync',
        severity: 'warning',
        executor: {
          kind: 'commit-regex-guard',
          config: {
            pattern: '^(feat|fix|chore|refactor|docs|test|build|ci)(\\([^)]+\\))?:\\s+.+',
            targetField: 'subject',
            remediationHint: t('gitAgent.teamAdminMrRulePresetConventionalHint') || 'Use Conventional Commits (e.g. feat(scope): summary).',
          },
        },
      },
      {
        id: 'team_rule_main_ancestry',
        name: t('gitAgent.teamAdminMrRulePresetMainAncestry'),
        description: t('gitAgent.teamAdminMrRulePresetMainAncestryDesc'),
        enabled: false,
        stage: 'before_sync',
        severity: 'blocking',
        executor: {
          kind: 'git-ancestry-guard',
          config: { mustIncludeRef: 'TARGET' },
        },
      },
      {
        id: 'team_rule_temp_branch_guard',
        name: t('gitAgent.teamAdminMrRulePresetTypecheck'),
        description: t('gitAgent.teamAdminMrRulePresetTypecheckDesc'),
        enabled: false,
        stage: 'before_sync',
        severity: 'blocking',
        executor: {
          kind: 'branch-glob-policy',
          config: { blockedSourceGlobs: ['temp/*', 'temp/**', 'wip/*', 'wip/**', 'debug/*', 'debug/**'] },
        },
      },
    ],
    [t]
  )

  const displayRules: MrCustomCheckRule[] = useMemo(() => {
    const existing = bundle.mrCheckRules || []
    const byId = new Map(existing.map((r) => [r.id, r]))
    const builtinIds = new Set(builtinPresets.map((p) => p.id))
    const mergedBuiltins = builtinPresets.map((preset) => {
      const saved = byId.get(preset.id)
      return saved ? { ...preset, enabled: saved.enabled, ...(saved.groupIds?.length ? { groupIds: saved.groupIds } : {}) } : preset
    })
    const customRules = existing.filter((r) => !builtinIds.has(r.id))
    return [...mergedBuiltins, ...customRules]
  }, [builtinPresets, bundle.mrCheckRules])

  const groupScopeOptions = useMemo(
    () => [{ value: '__all__', label: t('gitAgent.teamAdminSkillScopeAllBadge') }, ...groups.map((g) => ({ value: g.id, label: g.name }))],
    [groups, t]
  )

  const handleToggleRule = (rule: MrCustomCheckRule, nextEnabled: boolean) => {
    const existing = bundle.mrCheckRules || []
    const idx = existing.findIndex((r) => r.id === rule.id)
    const nextRules = idx >= 0 ? existing.map((r, i) => (i === idx ? { ...r, enabled: nextEnabled } : r)) : [...existing, { ...rule, enabled: nextEnabled }]
    const nextBundle: TeamGovernanceBundle = { ...bundle, mrCheckRules: nextRules }
    setBundle(nextBundle)
    void persistGovernance(nextBundle)
  }

  const handleRuleGroupChange = (rule: MrCustomCheckRule, groupValue: string) => {
    const nextGroupIds = groupValue && groupValue !== '__all__' ? [groupValue] : undefined
    const existing = bundle.mrCheckRules || []
    const idx = existing.findIndex((r) => r.id === rule.id)
    const updatedRule: MrCustomCheckRule = { ...rule, groupIds: nextGroupIds }
    if (!nextGroupIds) delete updatedRule.groupIds
    const nextRules = idx >= 0 ? existing.map((r, i) => (i === idx ? updatedRule : r)) : [...existing, updatedRule]
    const nextBundle: TeamGovernanceBundle = { ...bundle, mrCheckRules: nextRules }
    setBundle(nextBundle)
    void persistGovernance(nextBundle)
  }

  const stageLabel = (stage: MrCheckStage) => {
    if (stage === 'before_sync') return t('gitAgent.teamAdminMrRuleStageBeforeSync')
    if (stage === 'after_premerge') return t('gitAgent.teamAdminMrRuleStageAfterPremerge')
    if (stage === 'after_conflict_resolve') return t('gitAgent.teamAdminMrRuleStageAfterConflict')
    return t('gitAgent.teamAdminMrRuleStageAfterCreated')
  }

  const severityLabel = (severity: MrCheckSeverity) => {
    if (severity === 'blocking') return t('gitAgent.teamAdminMrRuleSeverityBlocking')
    if (severity === 'warning') return t('gitAgent.teamAdminMrRuleSeverityWarning')
    return t('gitAgent.teamAdminMrRuleSeverityInfo')
  }

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={t('gitAgent.teamAdminNavGovernance')}
        description={t('gitAgent.teamAdminGovernanceDesc')}
        titleAction={
          <Button variant="accent" size="sm" type="button" loading={savingGov} onClick={() => void persistGovernance(bundle)}>
            <LuSave className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminPublishGovBtn')}</span>
          </Button>
        }
      >
        <FormSection divided>
          <FormField
            layout="horizontal"
            controlWidth="wide"
            htmlFor="team-governance-name"
            label={t('gitAgent.teamAdminTeamNameLabel') || 'Team Name'}
            description={t('gitAgent.teamAdminTeamNameDesc') || 'Display name for this Team Server shown across connected clients and team switchers.'}
          >
            <TextInput
              id="team-governance-name"
              value={bundle.teamName || ''}
              placeholder={t('gitAgent.teamAdminTeamNamePlaceholder') || 'e.g. Core Platform Team'}
              maxLength={64}
              onChange={(e) => setBundle((prev) => ({ ...prev, teamName: e.target.value }))}
            />
          </FormField>

          <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminLockModelsLabel')} description={t('gitAgent.teamAdminLockModelsDesc')}>
            <SwitchToggle checked={bundle.lockPersonalModels} onCheckedChange={(next) => setBundle((prev) => ({ ...prev, lockPersonalModels: next }))} size="sm" />
          </FormField>

          <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminLockRulesLabel')} description={t('gitAgent.teamAdminLockRulesDesc')}>
            <SwitchToggle checked={bundle.lockPersonalRules} onCheckedChange={(next) => setBundle((prev) => ({ ...prev, lockPersonalRules: next }))} size="sm" />
          </FormField>

          <FormField layout="horizontal" controlAlign="end" label={t('gitAgent.teamAdminMandatoryGuardsLabel')} description={t('gitAgent.teamAdminMandatoryGuardsDesc')}>
            <SwitchToggle
              checked={bundle.mandatorySecretScan}
              onCheckedChange={(next) => setBundle((prev) => ({ ...prev, mandatorySecretScan: next, mandatoryCaseCollisionGuard: next }))}
              size="sm"
            />
          </FormField>
        </FormSection>
      </SettingsSectionCard>

      <SettingsSectionCard title={t('gitAgent.teamAdminMrRulesTitle')} description={t('gitAgent.teamAdminMrRulesDesc')}>
        <FormSection divided>
          {displayRules.map((rule) => (
            <FormField
              key={rule.id}
              layout="horizontal"
              controlAlign="end"
              label={rule.name}
              labelExtra={
                <span className="inline-flex items-center gap-1">
                  <Badge tone="neutral" size="mini" dot={false}>
                    {stageLabel(rule.stage)}
                  </Badge>
                  <Badge tone={rule.severity === 'blocking' ? 'fail' : rule.severity === 'warning' ? 'warn' : 'info'} size="mini" dot={false}>
                    {severityLabel(rule.severity)}
                  </Badge>
                </span>
              }
              description={rule.description}
            >
              <div className="inline-flex items-center gap-2">
                {groups.length > 0 && (
                  <Select
                    size="mini"
                    panelWidth="content"
                    className="w-32"
                    value={rule.groupIds?.[0] || '__all__'}
                    options={groupScopeOptions}
                    disabled={savingGov}
                    aria-label={(t('gitAgent.teamAdminMrRuleGroupScopeAria') || 'Target group scope for {name}').replace('{name}', rule.name)}
                    onChange={(val) => handleRuleGroupChange(rule, val)}
                  />
                )}
                <SwitchToggle size="sm" checked={rule.enabled} disabled={savingGov} onCheckedChange={(next) => handleToggleRule(rule, next)} aria-label={rule.name} />
              </div>
            </FormField>
          ))}
        </FormSection>
      </SettingsSectionCard>
    </div>
  )
}
