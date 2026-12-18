'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuActivity, LuCheck, LuCode, LuCopy, LuFileText, LuShieldCheck } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { useGitDriver } from '@/lib/git/driver'
import { buildMcpClientConfigSnippet, buildYggitDiagnosticsSkillMarkdown } from '@/lib/mcp/diagnostic-schemas'

import { McpAgentDistributionList } from './McpAgentDistributionList'
import { SettingsSectionCard } from './SettingsSectionCard'

type CopiedTarget = 'endpoint' | 'config' | 'skill' | null
type PreviewMode = 'config' | 'skill' | null

function resolveLoopbackMcpEndpoint(): string {
  if (typeof window === 'undefined') {
    return 'http://127.0.0.1:9009/api/mcp'
  }
  const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:'
  const port = window.location.port ? `:${window.location.port}` : ''
  return `${protocol}//127.0.0.1${port}/api/mcp`
}

export function McpInboundDiagnosticsCard() {
  const t = useT()
  const notify = useNotification()
  const { mode } = useGitDriver()
  const isEdge = mode === 'edge'

  const [endpointUrl, setEndpointUrl] = useState('http://127.0.0.1:9009/api/mcp')
  const [copiedTarget, setCopiedTarget] = useState<CopiedTarget>(null)
  const [previewMode, setPreviewMode] = useState<PreviewMode>(null)

  useEffect(() => {
    setEndpointUrl(resolveLoopbackMcpEndpoint())
  }, [])

  const configSnippet = useMemo(() => buildMcpClientConfigSnippet(endpointUrl), [endpointUrl])
  const skillMarkdown = useMemo(() => buildYggitDiagnosticsSkillMarkdown(endpointUrl), [endpointUrl])

  const copyWithFeedback = async (target: Exclude<CopiedTarget, null>, content: string, message: string) => {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedTarget(target)
      notify.success(message)
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev))
      }, 1800)
    } catch {
      notify.error(t('gitAgent.requestFailed') || 'Copy failed')
    }
  }

  const exposedTools = [
    {
      name: 'yggit_get_peer_activity',
      desc: t('gitAgent.mcpInboundToolPeerDesc') || 'Inspect sibling worktree dirty files, branch net changes, and overlapping modified files',
    },
    {
      name: 'yggit_predict_conflicts',
      desc: t('gitAgent.mcpInboundToolConflictDesc') || 'Run in-memory git merge-tree conflict prediction and deleted export/dependency checks',
    },
    {
      name: 'yggit_get_repo_diagnostics',
      desc: t('gitAgent.mcpInboundToolDiagDesc') || 'Aggregate redacted secret alerts, macOS case collisions, branch divergence, and Workdesk issues',
    },
    {
      name: 'yggit_get_recent_merges',
      desc: t('gitAgent.mcpInboundToolMergesDesc') || 'List recent trunk merges and Revert commit warnings',
    },
  ]

  return (
    <SettingsSectionCard
      title={
        <div className="flex items-center gap-2 flex-wrap">
          <LuActivity className="size-4 text-accent" />
          <span>{t('gitAgent.mcpInboundTitle') || 'External Coding Agent Read-Only Diagnostics (Yggit Inbound MCP)'}</span>
          {isEdge ? (
            <Badge tone="neutral" size="mini">
              {t('gitAgent.mcpInboundBadgeEdgeDisabled') || 'Unavailable in Edge Mode'}
            </Badge>
          ) : (
            <>
              <Badge tone="ok" size="mini">
                {t('gitAgent.mcpInboundBadgeReadOnly') || 'Read-Only · 4 Tools'}
              </Badge>
              <Badge tone="neutral" size="mini">
                <LuShieldCheck className="size-3 mr-0.5 inline" />
                {t('gitAgent.mcpInboundBadgeLoopback') || 'Loopback Only'}
              </Badge>
            </>
          )}
        </div>
      }
      description={
        t('gitAgent.mcpInboundDesc') ||
        'Expose one-way read-only Git, sibling worktree, and Workdesk diagnostics to local coding Agents so they can spot file overlaps and merge hazards early.'
      }
      descriptionTooltip={
        t('gitAgent.mcpInboundTooltip') ||
        '100% read-only queries (zero Git mutations, zero repo pollution). Accepts loopback 127.0.0.1 requests only with automatic secret redaction.'
      }
    >
      {isEdge ? (
        <div className="p-3 rounded-lg border border-dashed border-line bg-paper-2 text-xs text-ink-soft">
          {t('gitAgent.mcpInboundEdgeDisabledHint') ||
            'The inbound diagnostic MCP endpoint requires local Git repository access. Switch to Desktop App or Local Server mode to enable it.'}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-line bg-paper-2 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[11px] font-medium text-ink-soft">{t('gitAgent.mcpInboundEndpointLabel') || 'Local MCP URL'}:</span>
              <code className="truncate font-mono text-xs text-ink" data-testid="mcp-inbound-endpoint">
                {endpointUrl}
              </code>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button
                variant="default"
                size="sm"
                data-testid="mcp-copy-endpoint-btn"
                onClick={() => void copyWithFeedback('endpoint', endpointUrl, t('gitAgent.mcpInboundCopiedEndpoint') || 'Copied local MCP endpoint URL')}
              >
                {copiedTarget === 'endpoint' ? <LuCheck className="mr-1 size-3.5 text-ok" /> : <LuCopy className="mr-1 size-3.5" />}
                <span>{t('gitAgent.mcpInboundCopyEndpointBtn') || 'Copy URL'}</span>
              </Button>
              <Button
                variant="accent"
                size="sm"
                data-testid="mcp-copy-config-btn"
                onClick={() => void copyWithFeedback('config', configSnippet, t('gitAgent.mcpInboundCopiedConfig') || 'Copied MCP client config JSON')}
              >
                {copiedTarget === 'config' ? <LuCheck className="mr-1 size-3.5" /> : <LuCode className="mr-1 size-3.5" />}
                <span>{t('gitAgent.mcpInboundCopyConfigBtn') || 'Copy Config'}</span>
              </Button>
              <Button
                variant="default"
                size="sm"
                data-testid="mcp-copy-skill-btn"
                onClick={() => void copyWithFeedback('skill', skillMarkdown, t('gitAgent.mcpInboundCopiedSkill') || 'Copied yggit-diagnostics SKILL.md')}
              >
                {copiedTarget === 'skill' ? <LuCheck className="mr-1 size-3.5 text-ok" /> : <LuFileText className="mr-1 size-3.5" />}
                <span>{t('gitAgent.mcpInboundCopySkillBtn') || 'Copy Skill'}</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-ink-soft">{t('gitAgent.mcpInboundToolsHeading') || 'Exposed Read-Only Diagnostic Tools'}</span>
              <div className="flex items-center gap-1.5">
                <Button variant="plain" size="sm" onClick={() => setPreviewMode((prev) => (prev === 'config' ? null : 'config'))}>
                  <span>{previewMode === 'config' ? t('gitAgent.mcpInboundHidePreviewBtn') || 'Hide Preview' : t('gitAgent.mcpInboundPreviewConfigBtn') || 'Preview Config'}</span>
                </Button>
                <Button variant="plain" size="sm" onClick={() => setPreviewMode((prev) => (prev === 'skill' ? null : 'skill'))}>
                  <span>{previewMode === 'skill' ? t('gitAgent.mcpInboundHidePreviewBtn') || 'Hide Preview' : t('gitAgent.mcpInboundPreviewSkillBtn') || 'Preview SKILL.md'}</span>
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {exposedTools.map((tool) => (
                <div key={tool.name} className="p-2.5 rounded-lg border border-line/70 bg-panel flex flex-col gap-1">
                  <code className="text-[11px] font-mono font-semibold text-ink">{tool.name}</code>
                  <span className="text-[11px] text-ink-soft leading-relaxed">{tool.desc}</span>
                </div>
              ))}
            </div>
          </div>

          {previewMode && (
            <pre className="p-3 rounded-lg border border-line bg-paper-2 text-[11px] font-mono text-ink overflow-x-auto max-h-60 whitespace-pre-wrap">
              {previewMode === 'config' ? configSnippet : skillMarkdown}
            </pre>
          )}

          <McpAgentDistributionList endpointUrl={endpointUrl} />
        </div>
      )}
    </SettingsSectionCard>
  )
}
