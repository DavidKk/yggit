/**
 * Project Catalog Inventory, Custom Semantic Proposal Builder, & Baseline Categorization Engine.
 * Adheres to docs/technical/yggit-project-categorization-and-governance.md §4
 */

import type { GitProjectView } from '@/lib/git/types'

export interface GroupingMoveAction {
  projectId: string
  projectName: string
  currentGroup: string
  targetGroup: string
  reason: string
}

export interface ProjectGroupingPlan {
  version: 1
  createdAt: number
  sourceGroupName: string
  totalProjects: number
  newGroupsToCreate: string[]
  actions: GroupingMoveAction[]
}

export interface CompactProjectInventoryItem {
  id: string
  name: string
  group: string
  host: string
  remote: string
  dir: string
}

export interface ProposedProjectMoveInput {
  projectId?: unknown
  targetGroup?: unknown
  reason?: unknown
}

const CURATED_SEMANTIC_GROUPS = new Set(['后端微服务', '前端应用与编辑器', '基础架构与运维', '插件与扩展组件', '独立工作树与实验', 'GitHub / 个人项目'])

type ProjectCatalogLike = Pick<GitProjectView, 'id' | 'name'> & {
  group?: string | null
  localPath?: string | null
  httpsUrl?: string | null
}

export function extractRemoteHostAndSlug(httpsUrl?: string | null): { host: string; remote: string } {
  const raw = (httpsUrl || '').trim()
  if (!raw) return { host: 'local-only', remote: '' }
  try {
    const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`
    const parsed = new URL(withProto)
    const host = parsed.hostname.toLowerCase()
    const remote = parsed.pathname.replace(/^\/+/, '').replace(/\.git$/i, '')
    return { host: host || 'local-only', remote }
  } catch {
    const cleaned = raw.replace(/^git@/i, '').replace(/\.git$/i, '')
    const colonIdx = cleaned.indexOf(':')
    if (colonIdx > 0 && !cleaned.includes('://')) {
      return {
        host: cleaned.slice(0, colonIdx).toLowerCase(),
        remote: cleaned.slice(colonIdx + 1).replace(/^\/+/, ''),
      }
    }
    return { host: 'local-only', remote: cleaned }
  }
}

function extractCompactParentDir(localPath?: string | null): string {
  const clean = (localPath || '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (!clean) return ''
  const segments = clean.split('/').filter(Boolean)
  if (segments.length < 2) return ''
  const parent = segments[segments.length - 2] || ''
  const grandParent = segments.length >= 3 ? segments[segments.length - 3] || '' : ''
  if (!grandParent || /^(?:users|home|develop|workspace|projects|repos|code|src)$/i.test(grandParent)) {
    return /^(?:develop|workspace|projects|repos)$/i.test(parent) ? '' : parent
  }
  return `${grandParent}/${parent}`
}

/**
 * Build a compact, non-truncating project catalog summary so 120+ projects fit cleanly
 * inside a single LLM tool response (~4-6 KB) with full remote host & directory visibility.
 */
export function formatCompactProjectInventory(
  projects: readonly ProjectCatalogLike[],
  filters?: { group?: string; host?: string }
): {
  total: number
  matched: number
  groupCounts: Record<string, number>
  hostCounts: Record<string, number>
  projects: CompactProjectInventoryItem[]
} {
  const groupFilter = (filters?.group || '').trim().toLowerCase()
  const hostFilter = (filters?.host || '').trim().toLowerCase()
  const groupCounts: Record<string, number> = {}
  const hostCounts: Record<string, number> = {}
  const items: CompactProjectInventoryItem[] = []

  for (const p of projects) {
    const group = (p.group || '').trim() || '个人项目'
    const { host, remote } = extractRemoteHostAndSlug(p.httpsUrl)
    groupCounts[group] = (groupCounts[group] || 0) + 1
    hostCounts[host] = (hostCounts[host] || 0) + 1

    if (groupFilter && group.toLowerCase() !== groupFilter && !group.toLowerCase().includes(groupFilter)) {
      continue
    }
    if (hostFilter && !host.includes(hostFilter) && !remote.toLowerCase().includes(hostFilter)) {
      continue
    }

    items.push({
      id: p.id,
      name: p.name,
      group,
      host,
      remote,
      dir: extractCompactParentDir(p.localPath),
    })
  }

  return {
    total: projects.length,
    matched: items.length,
    groupCounts,
    hostCounts,
    projects: items,
  }
}

/**
 * Categorize a single project into an optimal baseline architectural / platform group.
 * Respects GitHub vs enterprise GitLab host boundaries so cross-platform projects are not mixed.
 */
export function determineTargetGroup(project: ProjectCatalogLike): { targetGroup: string; reason: string; isFallbackParentDir?: boolean } {
  const path = (project.localPath || '').toLowerCase()
  const url = (project.httpsUrl || '').toLowerCase()
  const name = (project.name || '').toLowerCase()
  const { host } = extractRemoteHostAndSlug(project.httpsUrl)

  // 1. Worktrees and playground environments
  if (path.includes('/worktree/') || path.includes('/tmp/') || name === 'test' || name.startsWith('test-') || name.startsWith('mock-')) {
    return {
      targetGroup: '独立工作树与实验',
      reason: '匹配到独立 Worktree 目录或临时实验环境',
    }
  }

  // 2. Public / personal GitHub repositories stay separated from enterprise GitLab groups
  if (host === 'github.com') {
    return {
      targetGroup: 'GitHub / 个人项目',
      reason: '按远端代码托管平台 github.com 独立归组，避免与企业 GitLab 混组',
    }
  }

  // 3. Infrastructure, DevOps, and Platform services
  if (
    path.includes('/develop/ops/') ||
    url.includes('yggit') ||
    name === 'yggdrasil' ||
    name.includes('server') ||
    name.includes('screenshot') ||
    name.includes('runner') ||
    name.includes('infra') ||
    name.includes('gateway')
  ) {
    return {
      targetGroup: '基础架构与运维',
      reason: '匹配到运维自动化、服务网关或平台基础设施',
    }
  }

  // 4. Backend Microservices & APIs
  if (
    path.includes('/develop/backend/') ||
    url.includes('/backend/') ||
    name.endsWith('-api') ||
    name.endsWith('-bff') ||
    name.endsWith('-service') ||
    name.endsWith('-grpc') ||
    name === 'admin'
  ) {
    return {
      targetGroup: '后端微服务',
      reason: '匹配到后端接口、BFF 架构或微服务模块',
    }
  }

  // 5. Frontend Applications & Editors
  if (
    path.includes('/develop/frontend/') &&
    (name.endsWith('-editor') || name.endsWith('-admin') || name.includes('landing-page') || name.includes('cloudframe') || name.includes('layout'))
  ) {
    return {
      targetGroup: '前端应用与编辑器',
      reason: '匹配到前端管理后台、画布编辑器或独立应用',
    }
  }

  // 6. Frontend Plugins, Components & Libraries
  if (
    name.includes('plugin') ||
    name.includes('component') ||
    name.includes('library') ||
    name.includes('sdk') ||
    url.includes('/frontend/') ||
    path.includes('/develop/frontend/')
  ) {
    return {
      targetGroup: '插件与扩展组件',
      reason: '匹配到扩展插件、公共组件库或前端依赖模块',
    }
  }

  // 7. Generic physical parent directory fallback (only for ungrouped items; never overrides curated semantic groups)
  if (project.localPath) {
    const segments = project.localPath.split('/').filter(Boolean)
    if (segments.length >= 2) {
      const parentDir = segments[segments.length - 2]
      if (parentDir && parentDir !== 'Develop' && parentDir !== 'develop') {
        return {
          targetGroup: `项目 / ${parentDir}`,
          reason: `根据物理父级目录 [${parentDir}] 进行归类`,
          isFallbackParentDir: true,
        }
      }
    }
  }

  return {
    targetGroup: '其他项目',
    reason: '通用项目归档',
    isFallbackParentDir: true,
  }
}

/**
 * Classify a collection of projects and produce a baseline ProjectGroupingPlan.
 * Preserves user-curated semantic groups (e.g. merged `后端微服务`) instead of reverting them to parent-dir fallbacks.
 */
export function classifyProjects(projects: readonly ProjectCatalogLike[], targetSourceGroup?: string): ProjectGroupingPlan {
  const normalizedSource = (targetSourceGroup || '').trim()
  const matchedSource = normalizedSource ? projects.filter((p) => (p.group || '个人项目') === normalizedSource) : []
  const usingFallbackAll = Boolean(normalizedSource) && matchedSource.length === 0
  const candidateProjects = normalizedSource && !usingFallbackAll ? matchedSource : projects

  const actions: GroupingMoveAction[] = []
  const groupSet = new Set<string>()

  for (const project of candidateProjects) {
    const currentGroup = (project.group || '').trim() || '个人项目'
    const { targetGroup, reason, isFallbackParentDir } = determineTargetGroup(project)

    // Never undo an already-assigned semantic group back to a generic parent-directory fallback.
    if (isFallbackParentDir && CURATED_SEMANTIC_GROUPS.has(currentGroup)) {
      continue
    }

    if (currentGroup !== targetGroup) {
      actions.push({
        projectId: project.id,
        projectName: project.name,
        currentGroup,
        targetGroup,
        reason,
      })
      groupSet.add(targetGroup)
    }
  }

  return {
    version: 1,
    createdAt: Date.now(),
    sourceGroupName: usingFallbackAll ? 'all' : normalizedSource || 'all',
    totalProjects: candidateProjects.length,
    newGroupsToCreate: Array.from(groupSet).sort(),
    actions,
  }
}

/**
 * Validate and hydrate a custom LLM-authored grouping proposal into a `ProjectGroupingPlan`
 * so custom user rules ("separate GitLab and GitHub", "split large group X") render directly
 * inside the interactive Checkbox `ProjectGroupingBoard` card in one turn.
 */
export function buildCustomProjectGroupingPlan(
  projects: readonly ProjectCatalogLike[],
  proposedMoves: readonly ProposedProjectMoveInput[],
  sourceGroup?: string
): ProjectGroupingPlan {
  const byId = new Map<string, ProjectCatalogLike>()
  const byNameLower = new Map<string, ProjectCatalogLike>()
  for (const p of projects) {
    byId.set(p.id, p)
    if (!byNameLower.has(p.name.toLowerCase())) {
      byNameLower.set(p.name.toLowerCase(), p)
    }
  }

  const existingGroups = new Set(projects.map((p) => (p.group || '').trim()).filter(Boolean))
  const seenIds = new Set<string>()
  const actions: GroupingMoveAction[] = []
  const newGroupSet = new Set<string>()

  for (const raw of proposedMoves) {
    const rawId = typeof raw?.projectId === 'string' ? raw.projectId.trim() : ''
    const targetGroup = typeof raw?.targetGroup === 'string' ? raw.targetGroup.trim() : ''
    if (!rawId || !targetGroup) continue
    const project = byId.get(rawId) ?? byNameLower.get(rawId.toLowerCase())
    if (!project || seenIds.has(project.id)) continue
    seenIds.add(project.id)

    const currentGroup = (project.group || '').trim() || '个人项目'
    if (currentGroup === targetGroup) continue

    const reason = typeof raw?.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : `调整分组至「${targetGroup}」`
    actions.push({
      projectId: project.id,
      projectName: project.name,
      currentGroup,
      targetGroup,
      reason,
    })
    if (!existingGroups.has(targetGroup)) {
      newGroupSet.add(targetGroup)
    }
  }

  return {
    version: 1,
    createdAt: Date.now(),
    sourceGroupName: (sourceGroup || '').trim() || 'custom',
    totalProjects: projects.length,
    newGroupsToCreate: Array.from(newGroupSet).sort(),
    actions,
  }
}

/**
 * Shared analysis payload builder used by both foreground and detached background `analyze_project_groups` handlers.
 */
export function buildProjectGroupingAnalysisPayload(projects: readonly ProjectCatalogLike[], args: Record<string, unknown> = {}): Record<string, unknown> {
  const existingGroups = Array.from(new Set(projects.map((p) => (p.group || '').trim()).filter(Boolean)))
  const sourceGroup = typeof args.sourceGroup === 'string' && args.sourceGroup.trim() ? args.sourceGroup.trim() : undefined
  const proposedMoves = Array.isArray(args.proposedMoves) ? (args.proposedMoves as ProposedProjectMoveInput[]) : null

  const plan = proposedMoves && proposedMoves.length > 0 ? buildCustomProjectGroupingPlan(projects, proposedMoves, sourceGroup) : classifyProjects(projects, sourceGroup)

  const groupedSummary: Record<string, string[]> = {}
  const groupReasons: Record<string, string> = {}
  for (const action of plan.actions) {
    if (!groupedSummary[action.targetGroup]) groupedSummary[action.targetGroup] = []
    groupedSummary[action.targetGroup].push(action.projectName)
    if (!groupReasons[action.targetGroup] && action.reason) {
      groupReasons[action.targetGroup] = action.reason
    }
  }
  const groupStats = Object.entries(groupedSummary).map(([targetGroup, names]) => ({
    targetGroup,
    count: names.length,
    reason: groupReasons[targetGroup] || '',
    sampleProjects: names.slice(0, 6),
  }))

  return {
    message:
      plan.actions.length === 0
        ? `已检查 ${plan.totalProjects} 个项目：当前均已归类到对应分组，无需再次调整。如需按自定义规则拆分，请先用 list_projects 查看项目远端与目录，再通过 analyze_project_groups 传入 proposedMoves 生成分组确认卡片。`
        : `已生成分组草案（仅目录元数据，尚未执行）：涉及 ${plan.actions.length} 个项目、${Object.keys(groupedSummary).length} 个目标分组，请在下方交互分组卡片中勾选确认后应用。`,
    totalProjects: plan.totalProjects,
    newGroupsToCreate: plan.newGroupsToCreate,
    existingGroups,
    groupStats,
    groupedSummary,
    plan,
  }
}
