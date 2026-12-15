/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { AgentProvider, useAgent } from '@/lib/agent/agent-context'
import type { AgentContextValue } from '@/lib/agent/agent-context-types'
import { BRANCH_AUDIT_CAPABILITY, BRANCH_AUDIT_TOOL_NAME } from '@/lib/agent/branch-audit-capability'
import { createBranchAuditTurn } from '@/lib/agent/branch-audit-turn'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import { planBranchAudit } from '@/lib/agent/page-capabilities'
import { runPageCapabilityAction } from '@/lib/agent/page-capability-executor'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import type { AgentChatMessage, AgentPersistedSuggestionCard } from '@/lib/agent/types'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import { getGitDriver } from '@/lib/git/driver'
import { parseDriverModeCookie, persistDriverModeCookie } from '@/lib/git/route-mode'
import type { GitLogView, GitProjectView } from '@/lib/git/types'

jest.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => mockRouter,
}))
jest.mock('@/lib/agent/openapi-client', () => ({
  testAgentConnection: jest.fn(),
  sendAgentCompletion: jest.fn(),
}))
jest.mock('@/lib/git/driver', () => ({
  ...jest.requireActual('@/lib/git/driver'),
  getGitDriver: jest.fn(),
}))

const mockRouter = { push: jest.fn() }
const input = { kind: 'local', prefix: 'merge/', mergedInto: 'master' }
const admin: GitProjectView = {
  id: 'admin-id',
  name: 'admin',
  group: '',
  host: 'local',
  localPath: '/checkout/alias/admin',
  canonicalLocalPath: '/checkout/admin',
  httpsUrl: 'https://git.example.com/team/admin.git',
  local: true,
  remote: false,
  authorized: false,
}
const originalFetch = globalThis.fetch
const reactEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }

function setCatalog(local: GitProjectView[], edge: GitProjectView[] = []) {
  const actual = jest.requireActual<typeof import('@/lib/git/driver')>('@/lib/git/driver')
  jest.mocked(getGitDriver).mockImplementation((mode) =>
    Object.assign(Object.create(actual.getGitDriver(mode)) as ReturnType<typeof getGitDriver>, {
      getProjects: async () => ({ projects: mode === 'local' ? local : edge, folders: [] }),
    })
  )
}

function setPermission(action: 'allow' | 'ask' | 'deny') {
  globalThis.fetch = jest.fn(async (url) => ({
    ok: url === '/api/git/agent/permissions' && window.location.pathname.startsWith('/local/'),
    json: async () => ({ data: { config: { rules: { read_status_log: action } } } }),
  })) as unknown as typeof fetch
}

function mountAudit(repo = admin.canonicalLocalPath!) {
  const execute = jest.fn(async (_args: Record<string, unknown>): Promise<Record<string, unknown>> => ({
    ok: true,
    kind: 'local',
    filters: { prefix: 'merge/', mergedInto: 'master' },
    mergedIntoRef: 'refs/heads/master',
    matchingLocal: 1,
    matchingRemote: 0,
    returned: 1,
    items: [{ kind: 'local', name: 'merge/ready' }],
  }))
  const unpublish = publishAgentProject({
    getProject: () => ({ view: { repo, remoteUrl: admin.httpsUrl } as GitLogView, mode: 'local', confirmWrite: jest.fn(), refresh: jest.fn() }),
    tools: [
      {
        name: BRANCH_AUDIT_TOOL_NAME,
        description: 'Audit branches',
        inputSchema: BRANCH_AUDIT_CAPABILITY.inputSchema,
        annotations: { readOnlyHint: true, consequentialHint: false },
        execute,
      },
    ],
  })
  return { execute, unpublish }
}

async function knownCard() {
  const result = await planBranchAudit({ args: { ...input, projectId: admin.id }, mode: 'local', repo: '', history: [] })
  if (!('card' in result) || !result.card) throw new Error('Expected a branch audit card.')
  return result.card
}

function clickOptions(card: AgentPersistedSuggestionCard) {
  let message: AgentChatMessage = { id: 'source', role: 'assistant', content: '', createdAt: 1, suggestionCard: card }
  return {
    card,
    actionId: card.actions[0].id,
    notify: { error: jest.fn(), success: jest.fn() },
    requestApproval: jest.fn<Promise<boolean>, []>().mockResolvedValue(true),
    updateMessage: (update: (previous: AgentChatMessage) => AgentChatMessage) => {
      message = update(message)
    },
    message: () => message,
  }
}

describe('Git branch audit across pages', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/local/settings/models')
    localStorage.clear()
    setCatalog([admin])
    setPermission('allow')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    localStorage.clear()
  })

  it('advertises the pending capability before Git loads and selects among exact eligible projects', async () => {
    const session = projectTurnTools('local', '', false)
    expect(session.definitions.map(({ function: definition }) => definition.name)).not.toContain('run_git_command')
    expect(session.definitions.find(({ function: definition }) => definition.name === BRANCH_AUDIT_TOOL_NAME)?.function.description).toContain('no mounted branch audit tool')

    const known = await knownCard()
    expect(known.actions[0].pageCapability).toMatchObject({
      args: input,
      projects: [{ id: admin.id, checkout: '/checkout/admin', mode: 'local' }],
      requiresSelection: false,
    })

    setCatalog(
      [admin, { ...admin, id: 'second', localPath: '/other/admin', canonicalLocalPath: '/other/admin' }],
      [{ ...admin, id: 'edge-handle', localPath: 'edge-handle', canonicalLocalPath: undefined, authorized: true }]
    )
    for (const projectId of [undefined, 'admin']) {
      const planned = await planBranchAudit({ args: { ...input, projectId }, mode: 'local', repo: '', history: [] })
      expect(planned).toMatchObject({
        card: { actions: [{ pageCapability: { args: input, requiresSelection: true, projects: [{ id: admin.id }, { id: 'second' }] } }] },
      })
    }
    const mounted = await planBranchAudit({ args: { ...input, projectId: admin.id }, mode: 'local', repo: '/checkout/admin', history: [], hasLiveTool: true })
    expect(mounted).toEqual({ liveArgs: input })
  })

  it('uses only the active workspace catalog and requires Local for merge ancestry', async () => {
    window.history.replaceState(null, '', '/settings/models')
    const edge = { ...admin, id: 'edge_admin', localPath: 'edge_admin', authorized: true }
    setCatalog([admin], [edge])
    jest.mocked(getGitDriver).mockClear()
    const unavailable = await planBranchAudit({ args: input, mode: 'edge', repo: '', history: [] })
    expect(unavailable).toMatchObject({ response: { ok: false, result: { status: 'requires_local_workspace' } } })
    expect(getGitDriver).not.toHaveBeenCalled()
    const available = await planBranchAudit({ args: { kind: 'local', prefix: 'merge/' }, mode: 'edge', repo: '', history: [] })
    expect(available).toMatchObject({ card: { actions: [{ pageCapability: { projects: [{ id: edge.id, mode: 'edge' }] } }] } })
    expect(getGitDriver).toHaveBeenCalledTimes(1)
    expect(getGitDriver).toHaveBeenCalledWith('edge')

    // When a mounted Edge project exposes yggit_audit_branches directly, merge ancestry runs live without forcing a workspace switch.
    const mountedSession = {
      cwd: undefined,
      definitions: [],
      execute: jest.fn(),
      hasBranchAudit: true,
      isActive: () => true,
      repo: edge.localPath,
    } as unknown as ReturnType<typeof projectTurnTools>
    const mountedTurn = createBranchAuditTurn('edge', mountedSession, false)
    const livePrep = await mountedTurn.prepare(
      'yggit_audit_branches',
      { kind: 'all', prefix: 'hotfix', mergedInto: 'test', notMergedInto: 'master' },
      [],
      new Set([BRANCH_AUDIT_TOOL_NAME]),
      false
    )
    expect(livePrep.pageResult).toBeUndefined()
    expect(livePrep.parsedArgs).toEqual({ kind: 'all', prefix: 'hotfix', mergedInto: 'test', notMergedInto: 'master' })
  })

  it('offers an Edge-to-Local handoff card for merge ancestry when a matching Local checkout exists and executes it on click', async () => {
    window.history.replaceState(null, '', '/git/edge_admin')
    const edge = { ...admin, id: 'edge_admin', localPath: 'edge_admin', authorized: true }
    setCatalog([admin], [edge])
    setPermission('allow')

    const planned = await planBranchAudit({
      args: { kind: 'local', onlyMerged: 'hotfix', mergedInto: 'test', notMergedInto: 'master' },
      mode: 'edge',
      repo: edge.localPath,
      history: [],
    })
    expect('card' in planned && planned.card).toBeTruthy()
    const card = ('card' in planned ? planned.card : undefined)!
    expect(card.actions[0].pageCapability).toMatchObject({
      allowModeSwitch: true,
      projects: [{ id: admin.id, mode: 'local', checkout: admin.canonicalLocalPath }],
      args: { kind: 'local', onlyMerged: true, patterns: ['*hotfix*'], mergedInto: 'test', notMergedInto: 'master' },
    })

    persistDriverModeCookie('edge')
    const options = clickOptions(card)
    let mounted: ReturnType<typeof mountAudit> | undefined
    let cookieAtNavigate: string | undefined
    const navigate = jest.fn((path: string) => {
      cookieAtNavigate = parseDriverModeCookie(document.cookie)
      window.history.pushState(null, '', path)
      mounted = mountAudit()
      mounted.execute.mockResolvedValueOnce({
        ok: true,
        kind: 'local',
        filters: { patterns: ['*hotfix*'], mergedInto: 'test', notMergedInto: 'master' },
        mergedIntoRef: 'refs/heads/test',
        notMergedIntoRef: 'refs/heads/master',
        matchingLocal: 1,
        matchingRemote: 0,
        returned: 1,
        items: [{ kind: 'local', name: 'hotfix/ready' }],
      })
    })
    try {
      await runPageCapabilityAction({ ...options, navigate })
      expect(cookieAtNavigate).toBe('local')
      expect(navigate).toHaveBeenCalledWith('/local/git/l_admin-id')
      expect(mounted?.execute).toHaveBeenCalledWith({
        kind: 'local',
        onlyMerged: true,
        patterns: ['*hotfix*'],
        mergedInto: 'test',
        notMergedInto: 'master',
      })
      expect(options.message().suggestionCard?.status).toBe('triggered')
      expect(options.message().content).toContain('hotfix/ready')
    } finally {
      mounted?.unpublish()
    }
  })

  it('defers Local catalog lookup until after navigating when Edge runtime blocks /api/git/projects with 403', async () => {
    window.history.replaceState(null, '', '/git/git.example.com/team/admin?remote=https%3A%2F%2Fgit.example.com%2Fteam%2Fadmin.git')
    const edge = { ...admin, id: 'edge_admin', localPath: 'edge_admin', authorized: true }
    const actual = jest.requireActual<typeof import('@/lib/git/driver')>('@/lib/git/driver')
    jest.mocked(getGitDriver).mockImplementation((mode) =>
      Object.assign(Object.create(actual.getGitDriver(mode)) as ReturnType<typeof getGitDriver>, {
        getProjects: async () => {
          if (mode === 'local' && !window.location.pathname.startsWith('/local/')) {
            throw new Error('403 Edge mode access is forbidden')
          }
          return { projects: mode === 'local' ? [admin] : [edge], folders: [] }
        },
      })
    )
    setPermission('allow')

    const planned = await planBranchAudit({
      args: { kind: 'all', patterns: ['*hotfix*'], mergedInto: 'test', notMergedInto: 'master' },
      mode: 'edge',
      repo: 'https://git.example.com/team/admin.git',
      history: [],
    })
    expect('card' in planned && planned.card).toBeTruthy()
    const card = ('card' in planned ? planned.card : undefined)!
    expect(card.actions[0].pageCapability?.projects[0]).toMatchObject({
      mode: 'local',
      checkout: '',
      route: '/local/git/git.example.com/team/admin?remote=https%3A%2F%2Fgit.example.com%2Fteam%2Fadmin.git',
    })

    persistDriverModeCookie('edge')
    const options = clickOptions(card)
    let mounted: ReturnType<typeof mountAudit> | undefined
    let cookieAtNavigate: string | undefined
    const navigate = jest.fn((path: string) => {
      cookieAtNavigate = parseDriverModeCookie(document.cookie)
      window.history.pushState(null, '', path)
      mounted = mountAudit()
      mounted.execute.mockResolvedValueOnce({
        ok: true,
        kind: 'all',
        filters: { patterns: ['*hotfix*'], mergedInto: 'test', notMergedInto: 'master' },
        mergedIntoRef: 'refs/heads/test',
        notMergedIntoRef: 'refs/heads/master',
        matchingLocal: 1,
        matchingRemote: 0,
        returned: 1,
        items: [{ kind: 'local', name: 'hotfix/v1' }],
      })
    })
    try {
      await runPageCapabilityAction({ ...options, navigate })
      expect(cookieAtNavigate).toBe('local')
      expect(navigate).toHaveBeenCalledWith('/local/git/git.example.com/team/admin?remote=https%3A%2F%2Fgit.example.com%2Fteam%2Fadmin.git')
      expect(options.message().suggestionCard?.status).toBe('triggered')
      expect(options.message().content).toContain('hotfix/v1')
    } finally {
      mounted?.unpublish()
    }
  })

  it('waits for the exact checkout on the canonical route and executes once across duplicate clicks', async () => {
    const options = clickOptions(await knownCard())
    const navigate = jest.fn((path: string) => window.history.pushState(null, '', path))
    const run = runPageCapabilityAction({ ...options, navigate })
    await runPageCapabilityAction({ ...options, navigate })
    expect(options.message().suggestionCard?.status).toBe('active')
    expect(navigate).toHaveBeenCalledWith('/local/git/l_admin-id')
    window.history.replaceState(null, '', '/local/git/git.example.com/team/admin')
    const { execute, unpublish } = mountAudit()
    try {
      await run
      expect(execute).toHaveBeenCalledTimes(1)
      expect(execute).toHaveBeenCalledWith(input)
      expect(options.message()).toMatchObject({ branchAuditRepo: 'local:/checkout/admin', suggestionCard: { status: 'triggered' } })
      expect(options.message().content).toContain('merge/ready')
    } finally {
      unpublish()
    }
  })

  it.each(['wrong checkout', 'denied', 'policy changed while awaiting approval'] as const)('keeps the card retryable with no tool call when %s', async (condition) => {
    const options = clickOptions(await knownCard())
    const navigate = (path: string) => {
      window.history.pushState(null, '', path)
      mounted = mountAudit(condition === 'wrong checkout' ? '/checkout/other' : undefined)
    }
    let mounted: ReturnType<typeof mountAudit> | undefined
    if (condition === 'denied') setPermission('deny')
    if (condition === 'policy changed while awaiting approval') {
      setPermission('ask')
      options.requestApproval.mockImplementationOnce(async () => {
        setPermission('deny')
        return true
      })
    }
    try {
      await runPageCapabilityAction({ ...options, navigate })
      expect(mounted?.execute).not.toHaveBeenCalled()
      expect(options.message().suggestionCard?.status).toBe('active')
      expect(options.notify.error).toHaveBeenCalledTimes(1)
    } finally {
      mounted?.unpublish()
    }
  })

  it('takes a structured model call from Settings and persists the verified result in the original chat', async () => {
    reactEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    jest.mocked(sendAgentCompletion).mockResolvedValueOnce({
      id: 'audit',
      content: '',
      toolCalls: [{ id: 'query', type: 'function', function: { name: BRANCH_AUDIT_TOOL_NAME, arguments: JSON.stringify(input) } }],
    })
    let context: AgentContextValue | undefined
    function CaptureAgent() {
      context = useAgent()
      return null
    }
    const root = createRoot(document.createElement('div'))
    let mounted: ReturnType<typeof mountAudit> | undefined
    const render = () =>
      root.render(
        <AgentProvider>
          <CaptureAgent />
        </AgentProvider>
      )
    try {
      await act(async () => render())
      const sourceSession = context!.sessionId
      await act(async () => context!.sendMessage('只查 merge/ 开头、已合并到 master 的本地分支'))
      const message = context!.messages.at(-1)!
      expect(mockRouter.push).not.toHaveBeenCalled()
      expect(message.suggestionCard?.actions[0].pageCapability?.args).toEqual(input)
      mockRouter.push.mockImplementationOnce((path: string) => {
        window.history.pushState(null, '', path)
        mounted = mountAudit()
        render()
      })
      await act(async () => context!.triggerSuggestionAction!(message.id, message.suggestionCard!.actions[0].id, `local:${admin.id}`))
      expect(mounted?.execute).toHaveBeenCalledWith(input)
      // Unified cross-module session keeps the conversation visible right on the destination Git page
      expect(context!.sessionId).toBe(sourceSession)
      expect(context!.messages.find(({ id }) => id === message.id)?.content).toContain('merge/ready')
      mounted?.unpublish()
      window.history.replaceState(null, '', '/local/settings/models')
      await act(async () => render())
      expect(context!.sessionId).toBe(sourceSession)
      expect(context!.messages.at(-1)).toMatchObject({
        id: message.id,
        content: expect.stringContaining('merge/ready'),
        branchAuditFilters: { prefix: 'merge/', mergedInto: 'master' },
        suggestionCard: { status: 'triggered' },
      })
    } finally {
      mounted?.unpublish()
      await act(async () => root.unmount())
      delete reactEnvironment.IS_REACT_ACT_ENVIRONMENT
    }
  })
})
