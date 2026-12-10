import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { DELTA_SNAPSHOT_TOOL_NAME } from '@/lib/agent/delta-snapshot-tool'
import { assessAgentToolCall } from '@/lib/agent/permissions'
import type { StagedDeltaBundle } from '@/lib/workdesk/delta-types'
import { executeLocalServerWorkdeskTool } from '@/services/agent/server-workdesk-tools'
import { writeStagedDeltaBundle } from '@/services/git/workdesk-delta-store'

describe('workdesk agent tasks store and CRUD tools', () => {
  let storeDir: string

  beforeEach(() => {
    storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-agent-tasks-'))
  })

  afterEach(() => {
    fs.rmSync(storeDir, { recursive: true, force: true })
  })

  it('supports full agent task lifecycle while protecting system Workdesk cards', () => {
    const presets = executeLocalServerWorkdeskTool('list_task_presets', {}, storeDir)
    expect(presets.ok).toBe(true)
    const presetList = presets.data?.presets as Array<{ presetId: string }>
    expect(Array.isArray(presetList)).toBe(true)
    expect(presetList.some((p) => p.presetId === 'preset_trunk_sync_conflict_watch')).toBe(true)

    const created = executeLocalServerWorkdeskTool(
      'create_agent_task',
      {
        title: 'Watch release migrations',
        instruction: 'Highlight any commits touching migrations on release branches.',
        category: 'merge',
        branchFilter: ['release/*'],
        pathFilter: ['migrations/'],
      },
      storeDir
    )
    expect(created.ok).toBe(true)
    const task = created.data?.task as { id: string; enabled: boolean }
    expect(task.enabled).toBe(true)

    // Stage a delta bundle matching this custom task scope
    const bundle: StagedDeltaBundle = {
      version: 1,
      snapshotId: 'snap_task_eval',
      mode: 'local',
      repoKey: 'repo_core',
      repoAlias: 'core-api',
      generatedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      skeleton: {
        snapshotId: 'snap_task_eval',
        mode: 'local',
        repoKey: 'repo_core',
        repoAlias: 'core-api',
        generatedAt: Date.now(),
        isBaselineInit: false,
        totalCommits: 3,
        totalFilesChanged: 2,
        totalGroups: 1,
        anomalies: [],
        groups: [
          {
            groupId: 'grp_1',
            branch: 'release/v2.4',
            ref: 'refs/heads/release/v2.4',
            topModules: ['migrations/'],
            commitCount: 3,
            fileCount: 2,
            contributorsCount: 1,
            riskFlags: ['sensitive_path'],
            anomalyKinds: [],
            sampleOid: 'abc1234',
            sampleSubject: 'add payout index migration',
          },
        ],
        remainingGroupsCount: 0,
        remainingCommitsCount: 0,
        workdeskHeadlines: [],
      },
      commits: [],
      fileHotspots: [],
      anomalyEvidence: {},
    }
    writeStagedDeltaBundle(bundle, storeDir)

    const runRes = executeLocalServerWorkdeskTool('run_workdesk_task', { taskId: task.id, snapshotId: 'snap_task_eval' }, storeDir)
    expect(runRes.ok).toBe(true)
    expect((runRes.data?.matches as Array<{ summary: string }>).length).toBe(1)

    const resultsRes = executeLocalServerWorkdeskTool('get_task_results', { taskId: task.id }, storeDir)
    expect(resultsRes.ok).toBe(true)
    expect((resultsRes.data?.results as unknown[]).length).toBe(1)

    const toggled = executeLocalServerWorkdeskTool('toggle_workdesk_task', { taskId: task.id, enabled: false }, storeDir)
    expect(toggled.ok).toBe(true)
    expect((toggled.data?.task as { enabled: boolean }).enabled).toBe(false)

    // System deterministic cards cannot be modified or deleted by Agent tools
    const sysUpdate = executeLocalServerWorkdeskTool('update_workdesk_task', { taskId: 'sync-default-branches', enabled: false }, storeDir)
    expect(sysUpdate.ok).toBe(false)
    const sysDelete = executeLocalServerWorkdeskTool('delete_agent_task', { taskId: 'sync-default-branches' }, storeDir)
    expect(sysDelete.ok).toBe(false)

    const del = executeLocalServerWorkdeskTool('delete_agent_task', { taskId: task.id }, storeDir)
    expect(del.ok).toBe(true)
    const listAfter = executeLocalServerWorkdeskTool('list_workdesk_tasks', { source: 'agent' }, storeDir)
    const remainingIds = (listAfter.data?.agentTasks as Array<{ id: string }>).map((t) => t.id)
    expect(remainingIds).not.toContain(task.id)
  })

  it('seeds only genuine semantic watch presets on initialization and persists user/preset deletions', () => {
    const firstList = executeLocalServerWorkdeskTool('list_workdesk_tasks', { source: 'agent' }, storeDir)
    expect(firstList.ok).toBe(true)
    const initialTasks = firstList.data?.agentTasks as Array<{ id: string; presetId?: string }>
    expect(initialTasks.map((t) => t.presetId)).toEqual(['preset_trunk_sync_conflict_watch'])

    // Deleting the seeded preset persists in dismissedPresetIds and does not resurrect
    const presetDel = executeLocalServerWorkdeskTool('delete_agent_task', { taskId: initialTasks[0].id }, storeDir)
    expect(presetDel.ok).toBe(true)

    const created = executeLocalServerWorkdeskTool(
      'create_agent_task',
      {
        title: 'User Custom Skill Watch',
        instruction: 'Review payment flow changes semantically.',
        category: 'review',
      },
      storeDir
    )
    expect(created.ok).toBe(true)
    const createdTask = created.data?.task as { id: string }

    const removed = executeLocalServerWorkdeskTool('delete_agent_task', { taskId: createdTask.id }, storeDir)
    expect(removed.ok).toBe(true)

    const secondList = executeLocalServerWorkdeskTool('list_workdesk_tasks', { source: 'agent' }, storeDir)
    expect((secondList.data?.agentTasks as unknown[]).length).toBe(0)
  })

  it('classifies readonly and write Workdesk / delta tools accurately in permissions', () => {
    expect(assessAgentToolCall(DELTA_SNAPSHOT_TOOL_NAME, { snapshotId: 'snap_1', view: 'commits' }).risk).toBe('readonly')
    expect(assessAgentToolCall('list_workdesk_tasks', {}).risk).toBe('readonly')
    expect(assessAgentToolCall('list_task_presets', {}).risk).toBe('readonly')
    expect(assessAgentToolCall('get_workdesk_task', { taskId: 'x' }).risk).toBe('readonly')
    expect(assessAgentToolCall('get_task_results', { taskId: 'x' }).risk).toBe('readonly')
    expect(assessAgentToolCall('create_agent_task', { title: 'x' }).risk).toBe('write')
    expect(assessAgentToolCall('delete_agent_task', { taskId: 'x' }).risk).toBe('write')
  })
})
