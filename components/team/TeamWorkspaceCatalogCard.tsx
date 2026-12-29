'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuBoxes, LuDownload } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { useGitDriver } from '@/lib/git/driver'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import type { TeamWorkspaceCatalog } from '@/lib/team/types'

import { useTeamClientBinding } from './useTeamClientBinding'

/**
 * Displays Team Multi-Repo Workspace Catalogs visible to the connected member's groups
 * and supports 1-click batch registration into the local repository catalog.
 */
export function TeamWorkspaceCatalogCard() {
  const t = useT()
  const notify = useNotification()
  const { driver, isEdge } = useGitDriver()
  const { status } = useTeamClientBinding()
  const [workspaces, setWorkspaces] = useState<TeamWorkspaceCatalog[]>([])
  const [importingId, setImportingId] = useState<string | null>(null)

  const loadWorkspaces = useCallback(async () => {
    if (!status.connected || typeof fetch !== 'function') {
      setWorkspaces([])
      return
    }
    try {
      const res = await fetchTeamProxy('/api/team/proxy/team/workspaces')
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { workspaces?: TeamWorkspaceCatalog[] } } | null
      if (body?.ok && Array.isArray(body.data?.workspaces)) {
        setWorkspaces(body.data.workspaces)
      }
    } catch {
      setWorkspaces([])
    }
  }, [status.connected])

  useEffect(() => {
    void loadWorkspaces()
  }, [loadWorkspaces, status.activeProfileId])

  if (!status.connected || workspaces.length === 0) return null

  const handleImportCatalog = async (ws: TeamWorkspaceCatalog) => {
    if (importingId || ws.repos.length === 0) return
    setImportingId(ws.id)
    let importedCount = 0
    try {
      if (isEdge) {
        await driver.createFolder(ws.name).catch(() => null)
        for (const repo of ws.repos) {
          await driver.addRemoteProject({ url: repo.remoteUrl, group: ws.name })
          importedCount += 1
        }
      } else {
        await fetch('/api/git/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'createFolder', folder: ws.name }),
        }).catch(() => null)

        for (const repo of ws.repos) {
          const res = await fetch('/api/git/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: repo.remoteUrl, group: ws.name }),
          })
          if (res.ok) importedCount += 1
        }
      }

      notify.success(
        (t('gitAgent.teamClientWorkspaceImportedToast') || 'Imported {count} repositories into "{name}"').replace('{count}', String(importedCount)).replace('{name}', ws.name)
      )
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setImportingId(null)
    }
  }

  return (
    <SettingsSectionCard title={t('gitAgent.teamClientWorkspacesTitle')} description={t('gitAgent.teamClientWorkspacesDesc')}>
      <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
        {workspaces.map((ws) => (
          <div key={ws.id} data-testid={`team-client-workspace-${ws.id}`} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-accent">
                <LuBoxes className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-xs font-semibold text-ink">{ws.name}</span>
                  <Badge tone="neutral" size="mini" dot={false}>
                    {(t('gitAgent.teamAdminWorkspaceRepoCountBadge') || '{count} repos').replace('{count}', String(ws.repos.length))}
                  </Badge>
                </div>
                {ws.description ? <p className="m-0 truncate text-[11px] text-ink-soft">{ws.description}</p> : null}
              </div>
            </div>
            <Button
              variant="accent"
              size="sm"
              type="button"
              data-testid={`team-import-workspace-btn-${ws.id}`}
              loading={importingId === ws.id}
              disabled={ws.repos.length === 0 || Boolean(importingId && importingId !== ws.id)}
              onClick={() => void handleImportCatalog(ws)}
            >
              <LuDownload className="size-3.5" aria-hidden="true" />
              <span>{importingId === ws.id ? t('gitAgent.teamClientWorkspaceImporting') : t('gitAgent.teamClientWorkspaceImportBtn')}</span>
            </Button>
          </div>
        ))}
      </div>
    </SettingsSectionCard>
  )
}
