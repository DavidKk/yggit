'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { LuDownload, LuRefreshCw, LuTrash2 } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, SwitchToggle } from '@/components/sk'
import { readApiErrorMessage } from '@/lib/api-error'
import type { ExternalAgentDistributionStatus, ExternalCodingAgentId } from '@/lib/mcp/diagnostic-schemas'

interface McpAgentDistributionListProps {
  endpointUrl: string
}

export function McpAgentDistributionList({ endpointUrl }: McpAgentDistributionListProps) {
  const t = useT()
  const notify = useNotification()
  const [targets, setTargets] = useState<ExternalAgentDistributionStatus[]>([])
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [syncMcpConfig, setSyncMcpConfig] = useState(true)

  const refreshTargets = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/mcp/distribute?endpointUrl=${encodeURIComponent(endpointUrl)}`)
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { targets?: ExternalAgentDistributionStatus[] } } | null
      if (res.ok && body?.ok && Array.isArray(body.data?.targets)) {
        setTargets(body.data.targets)
      }
    } finally {
      setLoading(false)
    }
  }, [endpointUrl])

  useEffect(() => {
    void refreshTargets()
  }, [refreshTargets])

  const handleDistribute = async (agentIds?: ExternalCodingAgentId[]) => {
    const key = agentIds && agentIds.length === 1 ? agentIds[0] : 'all'
    setBusyKey(key)
    try {
      const res = await fetch('/api/mcp/distribute', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpointUrl,
          agentIds,
          syncMcpConfig,
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        data?: {
          distributed?: ExternalCodingAgentId[]
          warnings?: string[]
          targets?: ExternalAgentDistributionStatus[]
        }
      } | null

      if (!res.ok || !body?.ok || !body.data) {
        notify.error(readApiErrorMessage(body, t('gitAgent.requestFailed') || 'Distribution failed'))
        return
      }

      if (Array.isArray(body.data.targets)) {
        setTargets(body.data.targets)
      }
      const count = body.data.distributed?.length ?? 0
      notify.success((t('gitAgent.mcpInboundDistributeSuccess') || 'Distributed to {count} global Agent directories').replace('{count}', String(count)))
      if (body.data.warnings && body.data.warnings.length > 0) {
        notify.error(body.data.warnings.join('; '))
      }
    } catch {
      notify.error(t('gitAgent.requestFailed') || 'Distribution failed')
    } finally {
      setBusyKey(null)
    }
  }

  const handleRemove = async (agentId: ExternalCodingAgentId) => {
    setBusyKey(`rm:${agentId}`)
    try {
      const res = await fetch('/api/mcp/distribute', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpointUrl,
          agentIds: [agentId],
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        data?: { targets?: ExternalAgentDistributionStatus[] }
      } | null

      if (!res.ok || !body?.ok || !body.data) {
        notify.error(readApiErrorMessage(body, t('gitAgent.requestFailed') || 'Removal failed'))
        return
      }
      if (Array.isArray(body.data.targets)) {
        setTargets(body.data.targets)
      }
      notify.success(t('gitAgent.mcpInboundRemoveSuccess') || 'Removed global yggit-diagnostics Skill and MCP entry')
    } catch {
      notify.error(t('gitAgent.requestFailed') || 'Removal failed')
    } finally {
      setBusyKey(null)
    }
  }

  const renderStatusBadge = (item: ExternalAgentDistributionStatus) => {
    const hasMcpSlot = Boolean(item.mcpConfigPath)
    if (item.skillInstalled || item.mcpConfigured) {
      const fullySynced = item.skillUpToDate && (!hasMcpSlot || !syncMcpConfig || item.mcpEndpointMatches)
      if (fullySynced) {
        const label = hasMcpSlot && item.mcpEndpointMatches ? t('gitAgent.mcpInboundStatusSynced') || 'Synced' : t('gitAgent.mcpInboundStatusSkillOnly') || 'Skill Installed'
        return (
          <Badge tone="ok" size="mini">
            {label}
          </Badge>
        )
      }
      return (
        <Badge tone="warn" size="mini">
          {t('gitAgent.mcpInboundStatusOutdated') || 'Update Needed'}
        </Badge>
      )
    }
    if (item.detected) {
      return (
        <Badge tone="neutral" size="mini">
          {t('gitAgent.mcpInboundStatusDetected') || 'Detected'}
        </Badge>
      )
    }
    return (
      <Badge tone="neutral" size="mini">
        {t('gitAgent.mcpInboundStatusNotDetected') || 'Not Detected'}
      </Badge>
    )
  }

  return (
    <div className="flex flex-col gap-2.5 border-t border-line/60 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-ink">{t('gitAgent.mcpInboundDistributeHeading') || 'Distribute to Local Coding Agents'}</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">{t('gitAgent.mcpInboundProtocolHint')}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <label className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-ink-soft">
            <SwitchToggle checked={syncMcpConfig} onCheckedChange={setSyncMcpConfig} size="sm" />
            <span>{t('gitAgent.mcpInboundSyncMcpToggle') || 'Sync MCP'}</span>
          </label>
          <Button variant="accent" size="sm" data-testid="mcp-distribute-all-btn" loading={busyKey === 'all'} disabled={Boolean(busyKey)} onClick={() => void handleDistribute()}>
            <LuDownload className="mr-1 size-3.5" />
            <span>{t('gitAgent.mcpInboundInstallDetectedBtn') || 'Install All'}</span>
          </Button>
        </div>
      </div>

      {!loading && targets.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
          {targets.map((item) => {
            const isInstalled = item.skillInstalled || item.mcpConfigured
            const hasMcpSlot = Boolean(item.mcpConfigPath)
            const needsUpdate = isInstalled && (!item.skillUpToDate || (hasMcpSlot && syncMcpConfig && !item.mcpEndpointMatches))

            return (
              <li key={item.id} data-testid={`mcp-agent-target-${item.id}`} className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-ink">{item.label}</span>
                    {renderStatusBadge(item)}
                  </div>
                  <div className="truncate font-mono text-[11px] text-ink-soft">
                    {item.skillPath}
                    {item.mcpConfigPath ? ` · ${item.mcpConfigPath}` : ''}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant={needsUpdate ? 'accent' : 'default'}
                    size="sm"
                    loading={busyKey === item.id}
                    disabled={Boolean(busyKey)}
                    onClick={() => void handleDistribute([item.id])}
                  >
                    {needsUpdate ? <LuRefreshCw className="mr-1 size-3" /> : <LuDownload className="mr-1 size-3" />}
                    <span>{needsUpdate ? t('gitAgent.mcpInboundUpdateOneBtn') || 'Update' : t('gitAgent.mcpInboundInstallOneBtn') || 'Install'}</span>
                  </Button>
                  {isInstalled && (
                    <Button
                      variant="plain"
                      size="icon"
                      aria-label={t('gitAgent.mcpInboundRemoveOneBtn') || 'Remove'}
                      tooltip={t('gitAgent.mcpInboundRemoveOneBtn') || 'Remove'}
                      loading={busyKey === `rm:${item.id}`}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleRemove(item.id)}
                    >
                      <LuTrash2 className="size-3.5 text-ink-soft hover:text-fail" />
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
