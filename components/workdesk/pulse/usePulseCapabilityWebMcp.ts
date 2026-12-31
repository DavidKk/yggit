'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'

import { usePageWebMcp } from '@/lib/mcp/usePageWebMcp'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'
import { buildPerceivedModulesFromSnapshots, projectPerceivedCapabilities, readCapabilityMapStore } from '@/lib/workdesk/capability-map-store'
import type { RepoPulseSummarySnapshot } from '@/lib/workdesk/pulse-snapshots'

/**
 * Exposes the read-only `yggit_get_capability_map` WebMCP tool across all `/workdesk/*` tabs
 * so Yggi and multi-Agent orchestrations can query cross-repository module & business capability boundaries directly.
 */
export function usePulseCapabilityWebMcp(snapshotsList: readonly RepoPulseSummarySnapshot[], enabled = true) {
  const snapshotsRef = useRef<readonly RepoPulseSummarySnapshot[]>(snapshotsList)

  useLayoutEffect(() => {
    snapshotsRef.current = snapshotsList
  }, [snapshotsList])

  const buildTools = useCallback((signal: AbortSignal): WebMcpToolDefinition[] => {
    return [
      {
        name: 'yggit_get_capability_map',
        description:
          'Read the Workdesk cross-repository module perception and Business Capability map, including per-repository module paths, file blast radius, trunk vs in-flight branch sync posture, and concurrent overlap warnings.',
        annotations: {
          readOnlyHint: true,
          untrustedContentHint: true,
          consequentialHint: false,
        },
        inputSchema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Optional filter matching capability name, module name, repository name, or ticket ID.',
            },
          },
          additionalProperties: false,
        },
        execute(input) {
          if (signal.aborted) return { capabilities: [], aiMappingEnabled: false }
          const store = readCapabilityMapStore()
          const modules = buildPerceivedModulesFromSnapshots(snapshotsRef.current)
          const projected = projectPerceivedCapabilities({
            modules,
            store,
            scope: 'global',
          })
          const q = typeof input?.query === 'string' ? input.query.trim().toLowerCase() : ''
          const filtered = q
            ? projected.filter(
                (row) =>
                  row.title.toLowerCase().includes(q) ||
                  row.correlationTokens.some((tok) => tok.toLowerCase().includes(q)) ||
                  row.repoSlices.some((s) => s.repoName.toLowerCase().includes(q) || s.moduleKeys.some((mk) => mk.toLowerCase().includes(q)))
              )
            : projected

          return {
            aiMappingEnabled: store.settings.enabled,
            boundModel: store.settings.boundModelName || null,
            boundModelTier: store.settings.boundModelTier || null,
            lastSyncedAt: store.lastSyncedAt || null,
            totalCapabilities: filtered.length,
            capabilities: filtered.map((row) => ({
              id: row.id,
              name: row.title,
              domainDesc: row.domainDesc || null,
              changeSummary: row.changeSummary || null,
              highlights: row.highlights,
              isAiGrouped: row.isAiGrouped,
              correlationTokens: row.correlationTokens,
              totalFilesCount: row.totalFilesCount,
              trunkFilesCount: row.trunkFilesCount,
              inFlightFilesCount: row.inFlightFilesCount,
              activeBranchCount: row.activeBranchCount,
              overlappingFiles: row.overlappingFiles,
              artifactTags: row.artifactTags,
              repositories: row.repoSlices.map((s) => ({
                repoKey: s.repoKey,
                repoName: s.repoName,
                modules: s.moduleKeys,
                syncState: s.syncState,
                totalFilesCount: s.totalFilesCount,
                trunkFilesCount: s.trunkFilesCount,
                inFlightFilesCount: s.inFlightFilesCount,
              })),
            })),
          }
        },
      },
    ]
  }, [])

  usePageWebMcp(enabled ? 'workdesk:capability-map' : null, buildTools)
}
