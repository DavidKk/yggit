import { CROSS_SCOPE_TOOL_NAMES, executeCrossScopeRecallTool } from '@/lib/agent/cross-scope-tools'
import { DELTA_SNAPSHOT_TOOL_NAME, parseInspectDeltaArgs } from '@/lib/agent/delta-snapshot-tool'
import { inspectClientEpisode, listClientEpisodes, readStoredPatterns } from '@/lib/agent/episode-store'
import type { AgentEpisodeRecord, AgentPatternMemory } from '@/lib/agent/memory-types'
import { MR_APPROVAL_AGENT_TOOL_NAMES } from '@/lib/agent/mr-approval-tools'
import { executeEdgeMrCommentTool } from '@/lib/agent/mr-comment-edge'
import { MR_COMMENT_AGENT_TOOL_NAMES } from '@/lib/agent/mr-comment-tools'
import { buildProjectGroupingAnalysisPayload, formatCompactProjectInventory } from '@/lib/agent/project-categorizer'
import { executeEdgeQuickMrTool } from '@/lib/agent/quick-mr-edge'
import { QUICK_MR_AGENT_TOOL_NAMES } from '@/lib/agent/quick-mr-tools'
import { REMOTE_REPO_AGENT_TOOL_NAMES } from '@/lib/agent/remote-repo-tools'
import type { AgentCodeAnnotation, AgentSidebarAnnotation } from '@/lib/agent/spotlight-context'
import type { AgentToolDefinition } from '@/lib/agent/types'
import { WORKDESK_AGENT_TOOL_NAMES } from '@/lib/agent/workdesk-agent-tools'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { projectOpenTarget } from '@/lib/git/project-access'
import type { GitProjectView } from '@/lib/git/types'
import { callMcpTool } from '@/lib/mcp/client'
import { listMcpServers } from '@/lib/mcp/storage'
import type { McpServerConfig } from '@/lib/mcp/types'
import { listSkills, saveSkill } from '@/lib/skills/storage'
import { isSkillAwarenessOptedIn, normalizeWatchCapabilities, type SkillDescriptor, type SkillExecutionScope } from '@/lib/skills/types'
import { type AgentTaskCategory, findWorkdeskTaskForSkill, inferWorkdeskDefaultsForSkill } from '@/lib/workdesk/agent-tasks'
import { createWorkdeskAgentTaskUi, executeEdgeWorkdeskAgentTool, fetchWorkdeskAgentTasks } from '@/lib/workdesk/agent-tasks-client'
import { inspectClientDeltaSnapshot } from '@/lib/workdesk/delta-query'
import { workdeskEngine } from '@/lib/workdesk/engine'
import type { SpotlightTarget } from '@/services/git/agent-impact'

export interface ToolExecutionResponse {
  ok: boolean
  result: unknown
  spotlightTargets?: SpotlightTarget[]
  sidebarSpotlightTargets?: AgentSidebarAnnotation[]
  codeAnnotation?: AgentCodeAnnotation
  uiNavigation?: {
    target: string
    taskId?: string
    itemId?: string
    reason?: string
  }
  projectNavigation?: {
    project: GitProjectView
    target: string
    url: string
  }
  uiPreference?: {
    type: 'theme'
    value: string
  }
}

async function getCatalogProjects(): Promise<GitProjectView[]> {
  try {
    if (typeof window === 'undefined') {
      const { listGitCatalog } = await import('@/services/git/projects')
      const catalog = listGitCatalog()
      return catalog.projects || []
    }
    const driver = getGitDriver()
    const catalog = await driver.getProjects()
    return catalog.projects || []
  } catch {
    return []
  }
}

/**
 * Converts enabled tools from connected MCP servers into AgentToolDefinition format.
 */
export function buildMcpToolDefinitions(servers: McpServerConfig[]): AgentToolDefinition[] {
  const definitions: AgentToolDefinition[] = []
  for (const s of servers) {
    if (!s.enabled || !s.tools) continue
    for (const t of s.tools) {
      if (!t.enabled) continue
      definitions.push({
        type: 'function',
        function: {
          name: `mcp__${s.id}__${t.name}`,
          description: `[MCP: ${s.name}] ${t.description || t.name}`,
          parameters: (t.inputSchema as { type: 'object'; properties: Record<string, unknown>; required?: string[] }) || {
            type: 'object',
            properties: {},
          },
        },
      })
    }
  }
  return definitions
}

/**
 * Handles client-side UI navigation, project catalog governance, external MCP calls,
 * and Edge-mode lightweight delta snapshot lookups. Returns `null` if the tool should
 * be dispatched to the LOCAL backend `/api/git/agent/tools`.
 */
export async function executeClientOrMcpTool(toolName: string, args: Record<string, unknown>, traceId?: string): Promise<ToolExecutionResponse | null> {
  if (toolName.startsWith('mcp__')) {
    const parts = toolName.split('__')
    const serverId = parts[1]
    const actualToolName = parts.slice(2).join('__')
    try {
      const servers = await listMcpServers()
      const server = servers.find((s) => s.id === serverId)
      if (!server) {
        return { ok: false, result: `MCP server "${serverId}" not found or disabled.` }
      }
      const res = await callMcpTool(server, actualToolName, args, traceId)
      return { ok: res.ok, result: res.ok ? res.result : res.error }
    } catch (err) {
      return { ok: false, result: err instanceof Error ? err.message : String(err) }
    }
  }

  if (toolName === 'navigate_ui') {
    const target = String(args.target || 'settings_models')
    const taskId = typeof args.taskId === 'string' && args.taskId.trim() ? args.taskId.trim() : undefined
    const itemId = typeof args.itemId === 'string' && args.itemId.trim() ? args.itemId.trim() : undefined
    const reason = args.reason ? String(args.reason) : '打开对应页面'
    return {
      ok: true,
      result: { message: `已为您打开界面: ${target}`, target, ...(taskId ? { taskId } : {}), ...(itemId ? { itemId } : {}), reason },
      uiNavigation: { target, ...(taskId ? { taskId } : {}), ...(itemId ? { itemId } : {}), reason },
    }
  }

  if (toolName === 'open_project') {
    const rawQuery = String(args.nameOrPath || '').trim()
    const needle = rawQuery.toLowerCase()
    if (!needle) {
      return { ok: false, result: { error: '请提供要打开的项目名称或路径' } }
    }
    try {
      const projects = await getCatalogProjects()
      let matched = projects.find((p) => p.name.toLowerCase() === needle || p.id.toLowerCase() === needle || (p.localPath && p.localPath.toLowerCase() === needle))
      if (!matched) {
        matched = projects.find((p) => p.name.toLowerCase().includes(needle) || (p.localPath && p.localPath.toLowerCase().includes(needle)))
      }
      let resolvedWorktreePath: string | undefined
      if (!matched && /[/\\]/.test(rawQuery)) {
        const normalizedQuery = rawQuery.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        const baseName = normalizedQuery.split('/').pop() || ''
        if (baseName) {
          const candidates = projects.filter((p) => p.localPath && p.name.toLowerCase() === baseName)
          const driver = getGitDriver()
          for (const candidate of candidates) {
            try {
              const log = await driver.readLog({ repo: candidate.localPath!, fast: true })
              const wtMatch = log.worktrees.find((wt) => wt.path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === normalizedQuery)
              if (wtMatch) {
                matched = candidate
                resolvedWorktreePath = wtMatch.path
                break
              }
            } catch {
              // Skip unreadable candidate repos during linked worktree lookup
            }
          }
        }
      }
      if (!matched) {
        return {
          ok: false,
          result: {
            error: `未找到匹配 "${args.nameOrPath}" 的项目。当前已注册的项目有: ${projects.map((p) => p.name).join(', ') || '暂无'}`,
            availableProjects: projects.map((p) => ({ id: p.id, name: p.name, localPath: p.localPath })),
          },
        }
      }
      const target = projectOpenTarget(matched) || matched.localPath || matched.httpsUrl || ''
      const url = resolvedWorktreePath ? `/git/l_${matched.id}?wt=${encodeURIComponent(resolvedWorktreePath)}` : `/git/l_${matched.id}`
      return {
        ok: true,
        result: {
          message: resolvedWorktreePath ? `已为您打开项目 "${matched.name}" 的工作区` : `已为您打开项目 "${matched.name}"`,
          project: {
            id: matched.id,
            name: matched.name,
            group: matched.group,
            localPath: matched.localPath,
            target,
            url,
            ...(resolvedWorktreePath ? { worktreePath: resolvedWorktreePath } : {}),
          },
        },
        projectNavigation: { project: matched, target, url },
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : '打开项目失败' } }
    }
  }

  if (toolName === 'list_projects') {
    try {
      const projectsList = await getCatalogProjects()
      const inventory = formatCompactProjectInventory(projectsList, {
        group: typeof args.group === 'string' ? args.group : undefined,
        host: typeof args.host === 'string' ? args.host : undefined,
      })
      return { ok: true, result: inventory }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : '获取项目列表失败' } }
    }
  }

  if (toolName === 'set_ui_theme') {
    const theme = String(args.theme || 'auto') as 'auto' | 'light' | 'dark'
    return {
      ok: true,
      result: {
        message: `已将应用外观切换为: ${theme === 'auto' ? '自动（跟随系统）' : theme === 'light' ? '浅色模式' : '深色模式'}`,
        theme,
      },
      uiPreference: { type: 'theme', value: theme },
    }
  }

  if (toolName === 'inspect_code_issue') {
    const rawFile = String(args.file || '').trim()
    const isKnownExtensionlessFile = /^(?:Dockerfile|Makefile|Jenkinsfile|Procfile|Gemfile|Rakefile|Vagrantfile|Brewfile|Podfile|LICENSE|README|CHANGELOG|AUTHORS|NOTICE)$/i.test(
      rawFile
    )
    if (
      !rawFile ||
      /^(?:unknown|none|n\/a|null|undefined|未提供|未知|无)/i.test(rawFile) ||
      /^[0-9a-f]{7,64}$/i.test(rawFile) ||
      (!/[/.]/.test(rawFile) && !isKnownExtensionlessFile)
    ) {
      return {
        ok: false,
        result: { error: `"${rawFile || 'empty'}" is not a valid repository file path. Pass an exact file path from the commit diff before calling inspect_code_issue.` },
      }
    }
    const annotation: AgentCodeAnnotation = {
      file: rawFile,
      startLine: Number(args.startLine) || 1,
      endLine: args.endLine ? Number(args.endLine) : undefined,
      commitHash: args.commitHash ? String(args.commitHash) : undefined,
      title: args.title ? String(args.title) : undefined,
      message: String(args.message || ''),
      severity: 'agent',
      author: 'Git Agent',
    }
    return {
      ok: true,
      result: { message: `Agent marked line ${annotation.startLine} in ${annotation.file}: ${annotation.message}`, annotation },
      codeAnnotation: annotation,
    }
  }

  if (toolName === 'spotlight_commits') {
    const rawTargets = Array.isArray(args.targets) ? args.targets : []
    const targets: SpotlightTarget[] = rawTargets
      .map((entry): SpotlightTarget | null => {
        if (typeof entry === 'string' && entry.trim()) {
          const hash = entry.trim()
          return {
            hash,
            shortHash: hash.slice(0, 7),
            role: 'primary',
            evidenceGrade: 'Fact',
            reason: 'Highlighted commit',
          }
        }
        if (entry && typeof entry === 'object' && typeof (entry as { hash?: unknown }).hash === 'string') {
          const rec = entry as Partial<SpotlightTarget> & { hash: string }
          const hash = rec.hash.trim()
          if (!hash) return null
          return {
            hash,
            shortHash: typeof rec.shortHash === 'string' && rec.shortHash.trim() ? rec.shortHash.trim() : hash.slice(0, 7),
            role: rec.role === 'related' || rec.role === 'candidate' ? rec.role : 'primary',
            evidenceGrade: rec.evidenceGrade === 'Derived' || rec.evidenceGrade === 'Hypothesis' ? rec.evidenceGrade : 'Fact',
            reason: typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason : 'Highlighted commit',
            ...(typeof rec.subject === 'string' ? { subject: rec.subject } : {}),
            ...(typeof rec.author === 'string' ? { author: rec.author } : {}),
            ...(typeof rec.date === 'string' ? { date: rec.date } : {}),
          }
        }
        return null
      })
      .filter((entry): entry is SpotlightTarget => entry !== null)
    return { ok: true, result: { message: `Spotlighted ${targets.length} commits in graph`, count: targets.length }, spotlightTargets: targets }
  }

  if (toolName === 'analyze_project_groups') {
    try {
      const projects = await getCatalogProjects()
      return {
        ok: true,
        result: buildProjectGroupingAnalysisPayload(projects, args),
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : '分析项目分组失败' } }
    }
  }

  if (toolName === 'apply_project_grouping') {
    try {
      const driver = getGitDriver()
      const groupsToCreate = Array.isArray(args.groupsToCreate) ? (args.groupsToCreate as string[]) : []
      const moves = Array.isArray(args.moves) ? (args.moves as Array<{ projectId: string; targetGroup: string }>) : []
      const beforeCatalog = await driver.getProjects().catch(() => null)
      const sourceGroupById = new Map((beforeCatalog?.projects ?? []).map((p) => [p.id, (p.group || '').trim()]))
      const affectedSourceGroups = new Set<string>()
      for (const groupName of groupsToCreate) {
        if (groupName && groupName.trim()) {
          await driver.createFolder(groupName.trim()).catch(() => {})
        }
      }
      let successCount = 0
      let failedCount = 0
      const settledByGroup: Record<string, string[]> = {}
      for (const move of moves) {
        if (!move.projectId || !move.targetGroup) continue
        const prevGroup = sourceGroupById.get(move.projectId)
        try {
          await driver.moveProject(move.projectId, move.targetGroup)
          successCount++
          const groupKey = move.targetGroup.trim()
          if (prevGroup && prevGroup !== groupKey) affectedSourceGroups.add(prevGroup)
          if (!settledByGroup[groupKey]) settledByGroup[groupKey] = []
          settledByGroup[groupKey].push(move.projectId)
        } catch {
          failedCount++
        }
      }
      const protectedFolders = new Set(['个人项目', '工作项目', '未分组'])
      const removedEmptyGroups: string[] = []
      const refreshed = successCount > 0 ? await driver.getProjects().catch(() => null) : null
      if (refreshed?.projects?.length && affectedSourceGroups.size > 0) {
        const nonEmptyGroups = new Set(refreshed.projects.map((p) => (p.group || '').trim()).filter(Boolean))
        for (const sourceGroup of affectedSourceGroups) {
          if (protectedFolders.has(sourceGroup) || nonEmptyGroups.has(sourceGroup)) continue
          try {
            await driver.deleteFolder(sourceGroup)
            removedEmptyGroups.push(sourceGroup)
          } catch {
            // Ignore empty folder cleanup failures
          }
        }
      }
      if (typeof window !== 'undefined' && (successCount > 0 || groupsToCreate.length > 0 || removedEmptyGroups.length > 0)) {
        window.dispatchEvent(new CustomEvent('yggit:projects_updated'))
      }
      if (successCount > 0) {
        if (refreshed?.projects?.length) {
          for (const targetGroup of Object.keys(settledByGroup)) {
            const members = refreshed.projects.filter((project) => (project.group || '个人项目').trim() === targetGroup).map((project) => project.id)
            if (members.length > 0) settledByGroup[targetGroup] = members
          }
        }
        await workdeskEngine.markOrganizationGroupsSettled(settledByGroup).catch(() => {})
      } else {
        await workdeskEngine.recomputeOrganizationHygiene().catch(() => {})
      }
      return {
        ok: failedCount === 0 || successCount > 0,
        result: {
          message:
            failedCount > 0
              ? `已更新 ${successCount} 个项目的分组归属（仅修改目录元数据，不移动磁盘文件），另有 ${failedCount} 个失败。`
              : `已更新 ${successCount} 个项目的分组归属（仅修改目录元数据，不移动磁盘文件）${removedEmptyGroups.length > 0 ? `，并清理空分组：${removedEmptyGroups.join('、')}` : ''}。`,
          createdGroups: groupsToCreate,
          removedEmptyGroups,
          movedCount: successCount,
          failedCount,
        },
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : '应用项目分组失败' } }
    }
  }

  if (toolName === 'list_skills') {
    try {
      const [skills, tasks] = await Promise.all([listSkills(), fetchWorkdeskAgentTasks().catch(() => [])])
      return {
        ok: true,
        result: {
          total: skills.length,
          skills: skills.map((s) => {
            const linked = findWorkdeskTaskForSkill(s, tasks)
            return {
              id: s.id,
              name: s.name,
              description: s.description,
              enabled: s.enabled,
              awarenessEnabled: isSkillAwarenessOptedIn(s),
              workdeskEnabled: Boolean(linked?.enabled),
              workdeskTaskId: linked?.id || null,
              workdeskCategory: linked?.category || null,
            }
          }),
        },
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : 'Failed to list skills' } }
    }
  }

  if (toolName === 'create_skill') {
    const name = typeof args.name === 'string' ? args.name.trim() : ''
    const description = typeof args.description === 'string' ? args.description.trim() : ''
    const instruction = typeof args.instruction === 'string' ? args.instruction.trim() : ''
    if (!name || !instruction) {
      return { ok: false, result: { error: 'name and instruction are required for create_skill' } }
    }
    try {
      const toStringList = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && Boolean(v.trim())).map((v) => v.trim()) : [])
      const now = Date.now()
      const skillId = `agent_skill_${now.toString(36)}`
      const desc = description || name
      const scope: SkillExecutionScope | undefined = args.scope === 'workdesk' || args.scope === 'repo' || args.scope === 'global' ? args.scope : undefined
      const requiredTools = toStringList(args.requiredTools)
      const mcpServers = toStringList(args.mcpServers)
      const compactHintRaw = typeof args.compactHint === 'string' ? args.compactHint.trim() : ''
      const compactHint = (compactHintRaw || instruction).replace(/\s+/g, ' ').trim().slice(0, 320)
      const awarenessEnabled = args.awarenessEnabled === true || args.enableOnWorkdesk === true
      const explicitCaps = normalizeWatchCapabilities(args.contextCapabilities)
      const singleLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()
      const fmLines = [`name: ${singleLine(name)}`, `description: ${singleLine(desc)}`]
      if (scope) fmLines.push(`scope: ${scope}`)
      if (requiredTools.length > 0) fmLines.push(`requiredTools: [${requiredTools.join(', ')}]`)
      if (mcpServers.length > 0) fmLines.push(`mcpServers: [${mcpServers.join(', ')}]`)
      if (compactHint) fmLines.push(`compactHint: ${singleLine(compactHint)}`)
      const triggers =
        scope || requiredTools.length > 0 || mcpServers.length > 0
          ? {
              ...(scope ? { scope } : {}),
              ...(requiredTools.length > 0 ? { requiredTools } : {}),
              ...(mcpServers.length > 0 ? { mcpServers } : {}),
            }
          : undefined
      const skill: SkillDescriptor = {
        id: skillId,
        name,
        description: desc,
        source: { type: 'local', uri: `agent://skills/${skillId}` },
        content: `---\n${fmLines.join('\n')}\n---\n\n# ${name}\n\n${instruction}\n`,
        compactHint,
        ...(triggers ? { triggers } : {}),
        awarenessEnabled,
        ...(explicitCaps.length > 0 ? { contextCapabilities: explicitCaps } : {}),
        enabled: true,
        trusted: true,
        createdAt: now,
        updatedAt: now,
      }
      await saveSkill(skill)

      let workdeskTask = null
      if (args.enableOnWorkdesk === true) {
        const defaults = inferWorkdeskDefaultsForSkill(skill)
        const taskCaps = explicitCaps.length > 0 ? explicitCaps : defaults.contextCapabilities
        workdeskTask = await createWorkdeskAgentTaskUi({
          skillId: skill.id,
          origin: 'agent',
          title: skill.name,
          description: skill.description,
          instruction,
          category: (typeof args.category === 'string' ? args.category : defaults.category) as AgentTaskCategory,
          events: Array.isArray(args.events) ? args.events.filter((v): v is 'revisit' | 'rewrite' | 'sync' => v === 'revisit' || v === 'rewrite' || v === 'sync') : defaults.events,
          repoFilter: Array.isArray(args.repoFilter) ? args.repoFilter.filter((v): v is string => typeof v === 'string') : defaults.repoFilter,
          branchFilter: Array.isArray(args.branchFilter) ? args.branchFilter.filter((v): v is string => typeof v === 'string') : defaults.branchFilter,
          pathFilter: Array.isArray(args.pathFilter) ? args.pathFilter.filter((v): v is string => typeof v === 'string') : defaults.pathFilter,
          alwaysInclude: typeof args.alwaysInclude === 'boolean' ? args.alwaysInclude : defaults.alwaysInclude,
          ...(taskCaps?.length ? { contextCapabilities: taskCaps } : {}),
          enabled: true,
        })
      }

      return {
        ok: true,
        result: {
          message: workdeskTask ? `Created Skill "${name}" and enabled it on Workdesk.` : `Created Skill "${name}" in Skills settings.`,
          skill: { id: skill.id, name: skill.name, description: skill.description },
          workdeskTask,
        },
      }
    } catch (err) {
      return { ok: false, result: { error: err instanceof Error ? err.message : 'Failed to create skill' } }
    }
  }

  if (CROSS_SCOPE_TOOL_NAMES.has(toolName)) {
    let serverEpisodes: AgentEpisodeRecord[] = []
    let serverPatterns: AgentPatternMemory[] = []
    if (getDriverMode() === 'local' && typeof fetch === 'function') {
      try {
        const res = await fetch('/api/git/agent/memory?limit=40')
        if (res.ok) {
          const payload = (await res.json()) as { episodes?: AgentEpisodeRecord[]; patterns?: AgentPatternMemory[] }
          if (Array.isArray(payload.episodes)) serverEpisodes = payload.episodes
          if (Array.isArray(payload.patterns)) serverPatterns = payload.patterns
        }
      } catch {
        // Fallback cleanly to client localStorage episodes
      }
    }
    const mergedEpMap = new Map<string, AgentEpisodeRecord>()
    for (const ep of [...serverEpisodes, ...listClientEpisodes({ limit: 40 })]) {
      const prev = mergedEpMap.get(ep.episodeId)
      if (!prev || ep.updatedAt > prev.updatedAt) mergedEpMap.set(ep.episodeId, ep)
    }
    const mergedPatMap = new Map<string, AgentPatternMemory>()
    for (const pat of [...serverPatterns, ...readStoredPatterns()]) {
      const prev = mergedPatMap.get(pat.patternId)
      if (!prev || pat.updatedAt > prev.updatedAt) mergedPatMap.set(pat.patternId, pat)
    }
    const mergedEpisodes = [...mergedEpMap.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    const mergedPatterns = [...mergedPatMap.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    const out = executeCrossScopeRecallTool(toolName, args, {
      listEpisodes: () => mergedEpisodes,
      inspectEpisode: (id) => mergedEpMap.get(id) ?? inspectClientEpisode(id),
      listPatterns: () => mergedPatterns,
    })
    return { ok: out.ok, result: out.ok ? out.data : { error: out.error } }
  }

  if (WORKDESK_AGENT_TOOL_NAMES.has(toolName) && getDriverMode() !== 'local') {
    return executeEdgeWorkdeskAgentTool(toolName, args)
  }

  if (QUICK_MR_AGENT_TOOL_NAMES.has(toolName) && getDriverMode() !== 'local') {
    return executeEdgeQuickMrTool(toolName, args)
  }

  if ((MR_COMMENT_AGENT_TOOL_NAMES.has(toolName) || MR_APPROVAL_AGENT_TOOL_NAMES.has(toolName) || REMOTE_REPO_AGENT_TOOL_NAMES.has(toolName)) && getDriverMode() !== 'local') {
    return executeEdgeMrCommentTool(toolName, args)
  }

  if (toolName === DELTA_SNAPSHOT_TOOL_NAME && getDriverMode() !== 'local') {
    const parsed = parseInspectDeltaArgs(args)
    if (!parsed) {
      return { ok: false, result: { error: 'snapshotId and view are required.' } }
    }
    const inspected = inspectClientDeltaSnapshot(parsed)
    return { ok: inspected.ok, result: inspected }
  }

  return null
}
