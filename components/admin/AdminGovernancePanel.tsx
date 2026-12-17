'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuBookOpen, LuSave } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, FormField, FormSection, Spinner, SwitchToggle } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import { dispatchTeamBindingUpdated } from '@/components/team/useTeamClientBinding'
import type { TeamGovernanceBundle } from '@/lib/team/types'
import { cn } from '@/lib/utils'

export function AdminGovernancePanel() {
  const t = useT()
  const notify = useNotification()
  const [bundle, setBundle] = useState<TeamGovernanceBundle>({
    lockPersonalModels: true,
    lockPersonalRules: true,
    mandatorySecretScan: true,
    mandatoryCaseCollisionGuard: true,
    teamSkills: [],
    mrCheckRules: [],
  })
  const [savingGov, setSavingGov] = useState(false)

  const [docId, setDocId] = useState('')
  const [repoScope, setRepoScope] = useState('*')
  const [markdown, setMarkdown] = useState('')
  const [indexingDoc, setIndexingDoc] = useState(false)

  const loadGovernance = useCallback(async () => {
    const res = await fetch('/api/team/proxy/admin/governance')
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: TeamGovernanceBundle } | null
    if (body?.ok && body.data) {
      setBundle(body.data)
    }
  }, [])

  useEffect(() => {
    void loadGovernance()
  }, [loadGovernance])

  const handleSaveGovernance = async () => {
    if (savingGov) return
    setSavingGov(true)
    try {
      const res = await fetch('/api/team/proxy/admin/governance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bundle),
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
      notify.success(t('gitAgent.teamAdminSavedGovernanceToast') || 'Published team governance policies')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingGov(false)
    }
  }

  const handleIndexKnowledge = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!docId.trim() || !markdown.trim() || indexingDoc) return
    setIndexingDoc(true)
    try {
      const res = await fetch('/api/team/proxy/admin/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docId: docId.trim(),
          repoScope: repoScope.trim() || '*',
          markdown: markdown.trim(),
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { chunkCount?: number } } | null
      if (!res.ok || !body?.ok) throw new Error(body?.error || `HTTP ${res.status}`)
      notify.success(t('gitAgent.teamAdminIndexedKnowledgeToast') || 'Indexed Markdown chunks into Team pgvector store')
      setDocId('')
      setMarkdown('')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setIndexingDoc(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <SettingsSectionCard
        title={t('gitAgent.teamAdminNavGovernance') || 'Governance & Member Locks'}
        description={t('gitAgent.teamAdminGovernanceDesc') || 'Manage team-enforced locks, hygiene guards, and pgvector knowledge specs.'}
      >
        <FormSection divided>
          <FormField
            layout="horizontal"
            controlWidth="wide"
            controlAlign="end"
            label="Lock Personal Model Configuration"
            description="Hide personal API key inputs on non-admin Clients and route 100% of AI requests through the Team Gateway."
          >
            <SwitchToggle checked={bundle.lockPersonalModels} onCheckedChange={(next) => setBundle((prev) => ({ ...prev, lockPersonalModels: next }))} size="sm" />
          </FormField>

          <FormField
            layout="horizontal"
            controlWidth="wide"
            controlAlign="end"
            label="Lock Personal Skills & Workdesk Rules"
            description="Prevent non-admin members from overriding team-standard Skills, Prompts, and Workdesk rules."
          >
            <SwitchToggle checked={bundle.lockPersonalRules} onCheckedChange={(next) => setBundle((prev) => ({ ...prev, lockPersonalRules: next }))} size="sm" />
          </FormField>

          <FormField
            layout="horizontal"
            controlWidth="wide"
            controlAlign="end"
            label="Mandatory Pre-Commit Secret & Case-Collision Guards"
            description="Enforce deterministic client-side secret regex scanning and macOS case-sensitivity checks across all members."
          >
            <SwitchToggle
              checked={bundle.mandatorySecretScan}
              onCheckedChange={(next) => setBundle((prev) => ({ ...prev, mandatorySecretScan: next, mandatoryCaseCollisionGuard: next }))}
              size="sm"
            />
          </FormField>
        </FormSection>

        <div className="mt-3 flex justify-end border-t border-line pt-3">
          <Button variant="accent" size="sm" type="button" disabled={savingGov} onClick={() => void handleSaveGovernance()}>
            {savingGov ? <Spinner className="size-3.5 mr-1 text-current" /> : <LuSave className="size-3.5 mr-1" aria-hidden="true" />}
            <span>Publish Governance Policy</span>
          </Button>
        </div>
      </SettingsSectionCard>

      <SettingsSectionCard
        title="Team Architecture & SOP Vector Knowledge Base (pgvector)"
        description="Upload Markdown architecture standards or MR checklists. Team Server chunks and indexes them into PostgreSQL pgvector + FTS for automatic semantic recall during conflict resolution and code reviews."
      >
        <form onSubmit={(e) => void handleIndexKnowledge(e)} className="flex flex-col gap-2.5 text-xs">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={docId}
              onChange={(e) => setDocId(e.target.value)}
              placeholder="Document ID (e.g. frontend-release-sop)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
            <input
              type="text"
              value={repoScope}
              onChange={(e) => setRepoScope(e.target.value)}
              placeholder="Repo Scope (* for all repos, or git.company.com/org/repo)"
              className={cn(FORM_CONTROL_H, formControlChrome, 'px-2.5 text-xs font-mono text-ink outline-none')}
            />
          </div>
          <textarea
            rows={6}
            value={markdown}
            onChange={(e) => setMarkdown(e.target.value)}
            placeholder="# Architecture Standard&#10;## Conflict & API Compatibility Rules&#10;- Never drop public RPC fields..."
            className="w-full resize-none rounded-lg border border-line bg-panel p-2.5 text-xs leading-relaxed text-ink outline-none focus:border-accent/60"
          />
          <div className="flex justify-end">
            <Button variant="accent" size="sm" type="submit" disabled={indexingDoc || !docId.trim() || !markdown.trim()}>
              {indexingDoc ? <Spinner className="size-3.5 mr-1 text-current" /> : <LuBookOpen className="size-3.5 mr-1" aria-hidden="true" />}
              <span>Chunk & Index into pgvector</span>
            </Button>
          </div>
        </form>
      </SettingsSectionCard>
    </div>
  )
}
