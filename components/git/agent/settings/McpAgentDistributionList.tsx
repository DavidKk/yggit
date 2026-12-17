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
    <div className="flex flex-col gap-2 pt-2 border-t border-line/60">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-ink-soft">
          {t('gitAgent.mcpInboundDistributeHeading') || 'One-Click Global Distribution to Local Coding Agents (Zero Repo Pollution)'}
        </span>
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-1.5 text-[11px] text-ink-soft cursor-pointer select-none">
            <SwitchToggle checked={syncMcpConfig} onCheckedChange={setSyncMcpConfig} size="sm" />
            <span>{t('gitAgent.mcpInboundSyncMcpToggle') || 'Also register global MCP config'}</span>
          </label>
          <Button variant="accent" size="sm" loading={busyKey === 'all'} disabled={Boolean(busyKey)} onClick={() => void handleDistribute()}>
            <LuDownload className="size-3.5 mr-1" />
            <span>{t('gitAgent.mcpInboundInstallDetectedBtn') || 'Distribute to Detected Agents'}</span>
          </Button>
        </div>
      </div>

      <p className="text-[11px] text-ink-soft leading-relaxed">
        {t('gitAgent.mcpInboundProtocolHint') ||
          'Protocol-level MCP initialize instructions are also enabled: compatible clients automatically receive usage guidelines upon connecting.'}
      </p>

      {!loading && targets.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {targets.map((item) => {
            const isInstalled = item.skillInstalled || item.mcpConfigured
            const hasMcpSlot = Boolean(item.mcpConfigPath)
            const needsUpdate = isInstalled && (!item.skillUpToDate || (hasMcpSlot && syncMcpConfig && !item.mcpEndpointMatches))

            return (
              <div
                key={item.id}
                data-testid={`mcp-agent-target-${item.id}`}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-line/70 bg-panel"
              >
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-ink">{item.label}</span>
                    {renderStatusBadge(item)}
                  </div>
                  <div className="text-[11px] text-ink-soft font-mono truncate">
                    {item.skillPath}
                    {item.mcpConfigPath ? ` · ${item.mcpConfigPath}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant={needsUpdate ? 'accent' : 'default'}
                    size="sm"
                    loading={busyKey === item.id}
                    disabled={Boolean(busyKey)}
                    onClick={() => void handleDistribute([item.id])}
                  >
                    {needsUpdate ? <LuRefreshCw className="size-3 mr-1" /> : <LuDownload className="size-3 mr-1" />}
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
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
