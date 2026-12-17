'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useState } from 'react'
import { LuArrowLeft, LuSave, LuTrash2, LuUsers } from 'react-icons/lu'

import { useConfirm } from '@/components/confirm/ConfirmProvider'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Form, FormActions, FormField, FormSection, TextInput } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import type { TeamGroupSummary } from '@/lib/team/types'

interface Props {
  groupId: string
}

export function AdminGroupEditor({ groupId }: Props) {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useConfirm()
  const isNew = groupId === 'new'

  const [loading, setLoading] = useState(!isNew)
  const [notFound, setNotFound] = useState(false)
  const [saving, setSaving] = useState(false)

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [memberCount, setMemberCount] = useState(0)

  const loadData = useCallback(async () => {
    if (isNew) return
    setNotFound(false)
    setLoading(true)
    try {
      const groupsRes = await fetch('/api/team/proxy/admin/groups')
      const groupsBody = (await groupsRes.json().catch(() => null)) as { ok?: boolean; data?: { groups?: TeamGroupSummary[] } } | null
      const found = (groupsBody?.data?.groups || []).find((g) => g.id === groupId)
      if (!found) {
        setNotFound(true)
        return
      }
      setName(found.name)
      setDescription(found.description || '')
      setMemberCount(found.memberCount || 0)
    } finally {
      setLoading(false)
    }
  }, [groupId, isNew])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleBack = () => {
    router.replace(modeHref('/settings/groups'))
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !name.trim()) return

    setSaving(true)
    try {
      const res = await fetch('/api/team/proxy/admin/groups', {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isNew
            ? {
                name: name.trim(),
                description: description.trim(),
              }
            : {
                id: groupId,
                name: name.trim(),
                description: description.trim(),
              }
        ),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error || `HTTP ${res.status}`)
      }
      notify.success(t('gitAgent.teamAdminSavedGroupToast'))
      handleBack()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = () => {
    if (isNew) return
    const performDelete = async () => {
      const res = await fetch(`/api/team/proxy/admin/groups?id=${encodeURIComponent(groupId)}`, { method: 'DELETE' })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !body?.ok) {
        notify.error(body?.error || `HTTP ${res.status}`)
        return
      }
      handleBack()
    }

    if (!confirm) {
      void performDelete()
      return
    }
    void confirm({
      title: t('gitAgent.teamAdminGroupDeleteConfirmTitle', { name }),
      description: t('gitAgent.teamAdminGroupDeleteConfirmDesc'),
      confirmLabel: t('common.remove'),
      confirmVariant: 'fail',
      onConfirm: performDelete,
    })
  }

  if (loading) {
    return <div className="rounded-lg border border-line bg-panel p-5 text-xs text-ink-soft">{t('common.loading') || '…'}</div>
  }

  if (notFound) {
    return (
      <SettingsSectionCard title={t('gitAgent.teamAdminNavGroups')} description={t('gitAgent.teamAdminGroupNotFoundDesc')}>
        <FormActions>
          <Button type="button" onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
        </FormActions>
      </SettingsSectionCard>
    )
  }

  return (
    <SettingsSectionCard
      title={isNew ? t('gitAgent.teamAdminGroupNewTitle') : t('gitAgent.teamAdminGroupEditTitle', { name })}
      description={isNew ? t('gitAgent.teamAdminGroupNewDesc') : t('gitAgent.teamAdminGroupEditDesc')}
      titleAction={
        !isNew ? (
          <Button variant="default" size="sm" type="button" onClick={() => router.push(modeHref(`/settings/groups/${encodeURIComponent(groupId)}/members`))}>
            <LuUsers className="size-3.5" aria-hidden="true" />
            <span>
              {t('gitAgent.teamAdminGroupManageMembersBtn')} ({memberCount})
            </span>
          </Button>
        ) : undefined
      }
    >
      <Form layout="horizontal" onSubmit={(e) => void handleSave(e)}>
        <FormSection divided>
          <FormField layout="horizontal" required label={t('gitAgent.teamAdminGroupFieldName')} description={t('gitAgent.teamAdminGroupFieldNameDesc')}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t('gitAgent.teamAdminGroupFieldNamePlaceholder')} />
          </FormField>

          <FormField layout="horizontal" label={t('gitAgent.teamAdminGroupFieldDesc')} description={t('gitAgent.teamAdminGroupFieldDescSub')}>
            <TextInput value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('gitAgent.teamAdminGroupFieldDescPlaceholder')} />
          </FormField>
        </FormSection>

        <FormActions>
          <Button type="button" disabled={saving} onClick={handleBack}>
            <LuArrowLeft className="size-3.5" aria-hidden="true" />
            <span>{t('gitAgent.teamAdminBackToList')}</span>
          </Button>
          <div className="flex items-center gap-2">
            {!isNew ? (
              <Button variant="outline-fail" type="button" disabled={saving} onClick={handleDelete}>
                <LuTrash2 className="size-3.5" aria-hidden="true" />
                <span>{t('common.remove')}</span>
              </Button>
            ) : null}
            <Button variant="accent" type="submit" loading={saving} disabled={!name.trim()}>
              <LuSave className="size-3.5" aria-hidden="true" />
              <span>{t('common.save')}</span>
            </Button>
          </div>
        </FormActions>
      </Form>
    </SettingsSectionCard>
  )
}
