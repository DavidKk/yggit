import type { AgentToolDefinition } from '@/lib/agent/types'
import type { InspectDeltaSnapshotArgs, InspectDeltaView } from '@/lib/workdesk/delta-types'

export const DELTA_SNAPSHOT_TOOL_NAME = 'yggit_inspect_delta_snapshot'

export const DELTA_SNAPSHOT_TOOL_DEFINITION: AgentToolDefinition = {
  type: 'function',
  function: {
    name: DELTA_SNAPSHOT_TOOL_NAME,
    description:
      'Read-only drill-down service for a staged Workdesk delta snapshot (`snapshotId`). Use ONLY when the L0 skeleton shows an anomaly, history rewrite, or multi-contributor hotspot that requires confirming exact authors, touched file paths, commits, or ref evidence. Skip calling this tool if the L0 skeleton is already clear enough for a 1-2 paragraph summary.',
    parameters: {
      type: 'object',
      properties: {
        snapshotId: {
          type: 'string',
          description: 'Snapshot handle ID from the L0 delta skeleton (e.g. "snap_abc123_def"). Required.',
        },
        view: {
          type: 'string',
          enum: ['commits', 'files', 'authors', 'evidence'],
          description: 'Detail dimension to inspect: commits, files, authors, or anomaly evidence. Required.',
        },
        branch: {
          type: 'string',
          description: 'Optional branch name filter (e.g. "feat/checkout").',
        },
        groupId: {
          type: 'string',
          description: 'Optional L0 cluster groupId filter (e.g. "grp_1").',
        },
        pathPrefix: {
          type: 'string',
          description: 'Optional path prefix filter (e.g. "src/payment/").',
        },
        refOrFindingId: {
          type: 'string',
          description: 'Optional anomaly ID or ref name when view="evidence".',
        },
        anomalyOnly: {
          type: 'boolean',
          description: 'When true and view="commits", return only rewrite/vanished commits.',
        },
        offset: {
          type: 'number',
          description: 'Pagination offset (default 0).',
        },
        limit: {
          type: 'number',
          description: 'Page size (clamped to max 30, default 15).',
        },
      },
      required: ['snapshotId', 'view'],
    },
  },
}

const VALID_VIEWS = new Set<InspectDeltaView>(['commits', 'files', 'authors', 'evidence'])

export function parseInspectDeltaArgs(raw: Record<string, unknown>): InspectDeltaSnapshotArgs | null {
  const snapshotId = typeof raw.snapshotId === 'string' ? raw.snapshotId.trim() : ''
  const rawView = typeof raw.view === 'string' ? (raw.view.trim() as InspectDeltaView) : null
  if (!snapshotId || !rawView || !VALID_VIEWS.has(rawView)) {
    return null
  }
  return {
    snapshotId,
    view: rawView,
    ...(typeof raw.branch === 'string' && raw.branch.trim() ? { branch: raw.branch.trim() } : {}),
    ...(typeof raw.groupId === 'string' && raw.groupId.trim() ? { groupId: raw.groupId.trim() } : {}),
    ...(typeof raw.pathPrefix === 'string' && raw.pathPrefix.trim() ? { pathPrefix: raw.pathPrefix.trim() } : {}),
    ...(typeof raw.refOrFindingId === 'string' && raw.refOrFindingId.trim() ? { refOrFindingId: raw.refOrFindingId.trim() } : {}),
    ...(typeof raw.anomalyOnly === 'boolean' ? { anomalyOnly: raw.anomalyOnly } : {}),
    ...(typeof raw.offset === 'number' ? { offset: raw.offset } : {}),
    ...(typeof raw.limit === 'number' ? { limit: raw.limit } : {}),
  }
}
