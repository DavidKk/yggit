import { matchesProjectQuery, projectOpenTarget, remoteIdentity } from '@/lib/git/project-access'
import { matchesTemporaryRepoQuery, type TemporaryRepo } from '@/lib/git/temporary-store'
import type { GitProjectView } from '@/lib/git/types'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'
import { parseGitHubRepo } from '@/services/git/remote-provider'

const querySchema = { type: 'string', maxLength: 256 }
const readOnly = { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false }
const navigation = { ...readOnly, readOnlyHint: false }
let nextProjectId = 0
const formActions = [
  { action: 'local', name: 'yggit_add_local_project', description: 'Open the project switcher and focus the local folder picker button. The user chooses a folder.' },
  { action: 'remote', name: 'yggit_add_remote_project', description: 'Open the Add Remote form for the user to enter the repository and submit.' },
  { action: 'group', name: 'yggit_import_remote_group', description: 'Open the remote group import form for the user to enter details and submit.' },
  { action: 'folder', name: 'yggit_create_project_folder', description: 'Open the New Folder form for the user to name the folder and submit.' },
] as const

export type ProjectFormAction = (typeof formActions)[number]['action']

export type ProjectMenuToolContext = {
  projects: GitProjectView[]
  temporaryRepos: TemporaryRepo[]
  currentPath: string
  blocked: boolean
  open: () => void
  close: () => void
  search: (query: string) => void
  openProject: (target: string) => void
  openForm: (action: ProjectFormAction) => void
  openWorkdesk: () => unknown
}

function catalogEntries(context: ProjectMenuToolContext, needle = '') {
  return [
    ...context.temporaryRepos
      .filter((repo) => matchesTemporaryRepoQuery(repo, needle))
      .map((repo) => ({
        key: `temporary:${repo.fingerprint}`,
        name: repo.name,
        label: '',
        folder: '',
        local: false,
        temporary: true,
        target: parseGitHubRepo(repo.remoteUrl) ? repo.remoteUrl : '',
      })),
    ...context.projects
      .filter((project) => matchesProjectQuery(project, needle))
      .map((project) => ({
        key: `saved:${project.id}`,
        name: project.name,
        label: project.label || '',
        folder: project.group,
        local: Boolean(project.localPath),
        temporary: false,
        target: projectOpenTarget(project),
      })),
  ]
}

function isCurrentProject(target: string, currentPath: string, local: boolean) {
  if (!target) return false
  if (target === currentPath) return true
  if (local) return false
  const identity = remoteIdentity(target)
  return Boolean(identity) && identity === remoteIdentity(currentPath)
}

export function buildProjectMenuTools(getContext: () => ProjectMenuToolContext | null): WebMcpToolDefinition[] {
  const ids = new Map<string, string>()
  function projectId(key: string) {
    let id = ids.get(key)
    if (!id) {
      id = `project-${++nextProjectId}`
      ids.set(key, id)
    }
    return id
  }

  function define(
    name: string,
    description: string,
    changesUi: boolean,
    properties: Record<string, unknown>,
    required: string[],
    run: (context: ProjectMenuToolContext, input: Record<string, unknown>) => unknown
  ): WebMcpToolDefinition {
    return {
      name,
      description,
      annotations: changesUi ? navigation : readOnly,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
      execute(input) {
        const context = getContext()
        if (!context) return webMcpError('context_stale', 'This project switcher is no longer active.')
        if (changesUi && context.blocked) return webMcpError('switcher_busy', 'Finish the active project action first.')
        return run(context, input ?? {})
      },
    }
  }

  function list(context: ProjectMenuToolContext, input: Record<string, unknown>, showSearch = false) {
    const { query = '', offset = 0, limit = 50 } = input
    if (
      typeof query !== 'string' ||
      query.length > 256 ||
      typeof offset !== 'number' ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return webMcpError('invalid_input', 'Use a query of up to 256 characters, a nonnegative integer offset, and a limit from 1 to 100.')
    }
    if (showSearch) context.search(query)
    const needle = query.trim().toLowerCase()
    const matches = catalogEntries(context, needle)
    const projects = matches.slice(offset, offset + limit).map(({ key, target, ...project }) => ({
      ...project,
      id: projectId(key),
      canOpen: Boolean(target),
      current: isCurrentProject(target, context.currentPath, project.local),
    }))
    return { ok: true, projects, total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null }
  }

  const listProperties = { query: querySchema, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } }
  return [
    define('yggit_open_project_switcher', 'Open the project switcher in the top-left header.', true, {}, [], (context) => {
      context.open()
      return { ok: true, status: 'accepted' }
    }),
    define('yggit_open_workdesk', 'Navigate to Workdesk in the current Git driver mode.', true, {}, [], (context) => context.openWorkdesk()),
    define('yggit_list_projects', 'List projects available in the project switcher. Use the returned IDs to switch projects.', false, listProperties, [], list),
    define(
      'yggit_search_projects',
      'Open and filter the project switcher with a search query. Use an empty query to clear it.',
      true,
      listProperties,
      ['query'],
      (context, input) => list(context, input, true)
    ),
    define(
      'yggit_switch_project',
      'Open an available project by its ID from the project list or search results.',
      true,
      { id: { type: 'string', minLength: 1 } },
      ['id'],
      (context, input) => {
        if (typeof input.id !== 'string' || !input.id) return webMcpError('invalid_input', 'Specify the project ID returned by the list or search tool.')
        const project = catalogEntries(context).find((entry) => ids.get(entry.key) === input.id)
        if (!project) return webMcpError('project_not_found', 'The project is no longer available. List projects again.')
        const { target } = project
        if (!target) return webMcpError('project_not_openable', 'This project requires a local checkout before it can be opened.')
        if (isCurrentProject(target, context.currentPath, project.local)) return { ok: true, status: 'already_open', id: input.id }
        context.openProject(target)
        return { ok: true, status: 'accepted', id: input.id }
      }
    ),
    ...formActions.map(({ action, name, description }) =>
      define(name, description, true, {}, [], (context) => {
        context.openForm(action)
        return { ok: true, status: 'awaiting_user' }
      })
    ),
  ]
}
