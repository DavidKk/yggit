/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentApprovalBanner } from '@/components/git/agent/AgentApprovalBanner'
import { AgentFormattedMessage } from '@/components/git/agent/AgentFormattedMessage'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { buildRuntimePermissionConfig, DEFAULT_AGENT_PERMISSION_MODE, defaultAgentPermissionStore } from '@/lib/agent/permissions'
import { extractProjectCandidatesFromBatchReport, extractRemainingBatchCheckpoint, formatProjectBatchMarkdown, mergeBatchProjectResults } from '@/lib/agent/project-batch-card'
import { buildProjectLookupMap, resolveProjectToken } from '@/lib/agent/project-route-resolver'
import { SpotlightContext, type SpotlightContextValue } from '@/lib/agent/spotlight-context'
import { executeDeferredApprovalCalls, executeTurnBatchWithApproval } from '@/lib/agent/turn-tool-executor'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockRouterPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush, replace: jest.fn(), back: jest.fn(), refresh: jest.fn(), prefetch: jest.fn() }),
  usePathname: () => '/local/workdesk',
}))

function buildAgentCtx(overrides: Partial<AgentContextValue> = {}): AgentContextValue {
  const defaultStore = defaultAgentPermissionStore()
  return {
    config: DEFAULT_MODEL_PROFILE.config,
    profiles: [DEFAULT_MODEL_PROFILE],
    activeProfileId: DEFAULT_MODEL_PROFILE.id,
    saveProfile: jest.fn(),
    deleteProfile: jest.fn(),
    selectProfile: jest.fn(),
    toggleProfileEnabled: jest.fn(),
    redactionOptions: DEFAULT_REDACTION_OPTIONS,
    setRedactionOptions: jest.fn(),
    permissionMode: 'ask_dangerous',
    setPermissionMode: jest.fn(),
    permissionConfig: defaultStore.local,
    permissionStore: defaultStore,
    setPermissionRule: jest.fn(),
    setPermissionScopeQuickAction: jest.fn(),
    pendingApproval: null,
    resolvePendingApproval: jest.fn(async () => {}),
    dockMode: 'dock-right',
    setDockMode: jest.fn(),
    messages: [],
    isProcessing: false,
    sendMessage: jest.fn(async () => {}),
    retryMessage: jest.fn(async () => {}),
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo: '977fe75d9c61d905',
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
    sessionId: 'sess-proj-test',
    sessions: [],
    switchSession: jest.fn(),
    createNewSession: jest.fn(),
    renameSession: jest.fn(),
    deleteSession: jest.fn(),
    resolveApprovalCard: jest.fn(async () => {}),
    triggerSuggestionAction: jest.fn(async () => {}),
    dismissSuggestionCard: jest.fn(),
    updateSuggestionCardPlan: jest.fn(),
    ...overrides,
  }
}

function buildSpotlightCtx(overrides: Partial<SpotlightContextValue> = {}): SpotlightContextValue {
  return {
    active: false,
    targets: [],
    targetsMap: new Map(),
    currentIndex: 0,
    currentTarget: null,
    focusedHash: null,
    codeAnnotation: null,
    setSpotlightTargets: jest.fn(),
    clearSpotlight: jest.fn(),
    nextTarget: jest.fn(),
    prevTarget: jest.fn(),
    focusTarget: jest.fn(),
    setFocusedHash: jest.fn(),
    setCodeAnnotation: jest.fn(),
    clearCodeAnnotation: jest.fn(),
    registerNavigateHandler: jest.fn(() => () => {}),
    sidebarBranchLookup: new Map([['master', { section: 'local', name: 'master' }]]),
    sidebarProjectLookup: buildProjectLookupMap([
      {
        id: 'repo-runner',
        name: 'browserless-runner-go',
        label: 'browserless-runner-go',
        group: '',
        host: 'gitlab',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/ops/browserless-runner-go.git',
        localPath: '/repos/browserless-runner-go',
        local: true,
        remote: true,
        authorized: true,
      },
      {
        id: 'repo-admin',
        name: 'admin',
        label: 'admin',
        group: '',
        host: 'gitlab',
        httpsUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
        localPath: '/repos/admin',
        local: true,
        remote: true,
        authorized: true,
      },
      {
        id: 'repo-test',
        name: 'test',
        label: 'test',
        group: '',
        host: 'github',
        httpsUrl: '',
        localPath: '/repos/test',
        local: true,
        remote: false,
        authorized: true,
      },
    ]),
    ...overrides,
  }
}

describe('Project list checklist, Markdown project chips, and auto-switch navigation', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    mockRouterPush.mockClear()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('extracts selectable project candidates and formats Markdown result bullets from batch reports', () => {
    const preflightReport = {
      dryRun: true,
      summaryText: '本地安全预检完成',
      succeededItems: [{ repoId: 'repo-1', repoAlias: 'browserless-runner-go', branch: 'master', remote: 'origin', reasonMessage: '本地状态安全，可执行同步' }],
      unresolvedItems: [{ repoId: 'repo-2', repoAlias: 'admin', branch: 'master', status: 'skipped', reasonMessage: '当前分支存在冲突', suggestion: '请先处理冲突' }],
    }

    const candidates = extractProjectCandidatesFromBatchReport(preflightReport)
    expect(candidates).toHaveLength(2)
    expect(candidates[0]).toMatchObject({ id: 'repo-1', repoId: 'repo-1', name: 'browserless-runner-go', branch: 'master', operable: true, status: 'operable' })
    expect(candidates[1]).toMatchObject({ id: 'repo-2', repoId: 'repo-2', name: 'admin', operable: false, status: 'skipped' })

    const execReport = {
      dryRun: false,
      summaryText: '已通过安全队列完成任务【sync-default-branches】：成功 1 个，未完成（失败/跳过）1 个：',
      succeededItems: [{ repoId: 'repo-1', repoAlias: 'browserless-runner-go', branch: 'master', status: 'succeeded', reasonMessage: '分支 master 已同步' }],
      unresolvedItems: [{ repoId: 'repo-2', repoAlias: 'shopline-cli-v2', branch: 'main', status: 'failed', reasonMessage: '同步失败：无权限' }],
    }
    const markdown = formatProjectBatchMarkdown(execReport)
    expect(markdown).toContain('- `browserless-runner-go` (`master`) · 分支 master 已同步')
    expect(markdown).toContain('- `shopline-cli-v2` (`main`) · **同步失败**：无权限')
  })

  it('resolves projectCandidates before deferral and filters execute_workdesk_batch repoIds after selection', async () => {
    let deferred: Parameters<NonNullable<Parameters<typeof executeTurnBatchWithApproval>[0]['onDeferApproval']>>[0] | null = null
    const executedCalls: Array<{ toolName: string; parsedArgs: Record<string, unknown> }> = []

    await executeTurnBatchWithApproval({
      calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches', repoIds: ['repo-1', 'repo-2'] } }],
      navigated: false,
      permissionConfig: buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE),
      resolveProjectPreview: async () => [
        { id: 'repo-1', repoId: 'repo-1', name: 'browserless-runner-go', branch: 'master', operable: true, status: 'operable' },
        { id: 'repo-2', repoId: 'repo-2', name: 'shopline-cli-v2', branch: 'main', operable: true, status: 'operable' },
      ],
      onDeferApproval: (payload) => {
        deferred = payload
      },
      executeCall: async (call) => ({ ok: true, result: { call } }),
    })

    expect(deferred).not.toBeNull()
    expect(deferred!.approval.projectCandidates).toHaveLength(2)

    await executeDeferredApprovalCalls({
      calls: deferred!.calls,
      selectedIds: ['repo-2'],
      execOptions: { permissionMode: 'skip_all', permissionConfig: buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE), approved: true },
      executeCall: async (call) => {
        executedCalls.push({ toolName: call.toolName, parsedArgs: call.parsedArgs })
        return { ok: true, result: { ok: true } }
      },
    })

    expect(executedCalls).toHaveLength(1)
    expect(executedCalls[0]?.parsedArgs.repoIds).toEqual(['repo-2'])
  })

  it('renders pre-execution selectable project checklist and post-execution Markdown project links in AgentApprovalBanner', async () => {
    const resolvePendingApproval = jest.fn(async () => {})
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider
              value={buildAgentCtx({
                pendingApproval: {
                  id: 'app-proj-1',
                  source: 'client',
                  tool: 'execute_workdesk_batch',
                  args: { taskId: 'sync-default-branches' },
                  commandPreview: 'execute_workdesk_batch({"taskId":"sync-default-branches"})',
                  risk: 'write',
                  scope: 'remote',
                  category: 'remote_fetch_pull',
                  summary: '分批执行：同步默认分支 (2 个仓库)',
                  projectCandidates: [
                    { id: 'repo-runner', repoId: 'repo-runner', name: 'browserless-runner-go', branch: 'master', operable: true, status: 'operable', reasonMessage: '可安全快进' },
                    { id: 'repo-admin', repoId: 'repo-admin', name: 'admin', branch: 'master', operable: true, status: 'operable', reasonMessage: '可安全快进' },
                  ],
                  createdAt: Date.now(),
                },
                resolvePendingApproval,
              })}
            >
              <AgentApprovalBanner />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('涉及项目（已选 2/2）')
    const runBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('执行所选'))
    expect(runBtn).toBeDefined()
    expect(host.textContent).not.toContain('删除')

    // Click project chip -> automatically switches route to that project
    const projectBtn = host.querySelector<HTMLButtonElement>('button[data-project-id="repo-runner"]')
    expect(projectBtn?.textContent).toContain('browserless-runner-go')
    await act(async () => {
      projectBtn!.click()
    })
    expect(mockRouterPush).toHaveBeenCalledWith(expect.stringContaining('/git/git.inshopline.com/shopline/center-1/website/ops/browserless-runner-go'))

    // Uncheck first project checkbox, then approve -> forwards narrowed selectedIds
    const checkboxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    expect(checkboxes.length).toBeGreaterThanOrEqual(3) // selectAll + 2 rows
    await act(async () => {
      checkboxes[1]!.click()
    })
    expect(host.textContent).toContain('涉及项目（已选 1/2）')

    await act(async () => {
      runBtn!.click()
    })
    expect(resolvePendingApproval).toHaveBeenCalledWith(true, { selectedIds: ['repo-admin'] })

    // Post-execution card renders Markdown result list with clickable project chips
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx()}>
              <AgentApprovalBanner
                messageId="msg-exec-1"
                approvalCard={{
                  approval: {
                    id: 'app-proj-done',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'sync-default-branches' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'write',
                    summary: '分批执行：同步默认分支 (2 个仓库)',
                    createdAt: Date.now(),
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches' } }],
                  status: 'approved',
                  projectResults: [
                    { id: 'repo-runner', repoId: 'repo-runner', name: 'browserless-runner-go', branch: 'master', status: 'failed', reasonMessage: '无权限下载' },
                    { id: 'repo-admin', repoId: 'repo-admin', name: 'admin', branch: 'master', status: 'succeeded', reasonMessage: '分支 master 已同步' },
                  ],
                  resultSummary: '已通过安全队列完成任务【sync-default-branches】：\n- `browserless-runner-go` (`master`) — 无权限下载\n- `admin` (`master`) — 分支 master 已同步',
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    const bullets = host.querySelectorAll('li')
    expect(bullets).toHaveLength(2)
    expect(bullets[0]?.getAttribute('data-batch-status')).toBe('fail')
    expect(bullets[0]?.querySelector('svg')).not.toBeNull()
    expect(bullets[1]?.getAttribute('data-batch-status')).toBe('ok')
    expect(bullets[1]?.querySelector('svg')).not.toBeNull()
    // Partial failure (1 failed + 1 succeeded) must NOT use green ok badge
    expect(host.textContent).toContain('已执行')
    const failedChip = host.querySelector<HTMLButtonElement>('button[data-project-id="repo-runner"]')
    expect(failedChip?.getAttribute('data-project-tone')).toBe('fail')
    expect(failedChip?.className).toContain('text-fail')
    expect(failedChip?.className).not.toContain('text-accent')

    const adminChip = host.querySelector<HTMLButtonElement>('button[data-project-id="repo-admin"]')
    expect(adminChip?.getAttribute('data-project-tone')).toBe('accent')
    expect(adminChip).not.toBeNull()
    mockRouterPush.mockClear()
    await act(async () => {
      adminChip!.click()
    })
    expect(mockRouterPush).toHaveBeenCalledWith(expect.stringContaining('/git/git.inshopline.com/shopline/center-1/website/backend/admin'))

    // All-failed batch card must show failed badge and red project chips (never green)
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx()}>
              <AgentApprovalBanner
                messageId="msg-exec-all-fail"
                approvalCard={{
                  approval: {
                    id: 'app-proj-fail',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'sync-default-branches' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'write',
                    summary: '分批执行：同步默认分支 (1 个仓库)',
                    createdAt: Date.now(),
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches' } }],
                  status: 'approved',
                  projectResults: [{ id: 'repo-runner', repoId: 'repo-runner', name: 'browserless-runner-go', branch: 'master', status: 'failed', reasonMessage: '无权限下载' }],
                  resultSummary: '已通过安全队列完成任务【sync-default-branches】：成功 0 个，未完成 1 个：\n- `browserless-runner-go` (`master`) — 同步失败：无权限下载',
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })
    expect(host.textContent).toContain('执行失败')
    expect(host.textContent).not.toContain('已执行')
    expect(host.querySelector('button[data-project-id="repo-runner"]')?.getAttribute('data-project-tone')).toBe('fail')
  })

  it('renders inline project markers in AgentFormattedMessage without false-matching common words like test', async () => {
    const spotlightCtx = buildSpotlightCtx()
    expect(resolveProjectToken('test', spotlightCtx.sidebarProjectLookup, { explicitMarkup: false })).toBeNull()
    expect(resolveProjectToken('browserless-runner-go', spotlightCtx.sidebarProjectLookup, { explicitMarkup: false })?.match.id).toBe('repo-runner')

    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={spotlightCtx}>
            <AgentFormattedMessage content={'请先检查 **admin** 和 `browserless-runner-go`，另外这里的 test 只是一个普通词。'} />
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.querySelector('button[data-project-id="repo-admin"]')).not.toBeNull()
    expect(host.querySelector('button[data-project-id="repo-runner"]')).not.toBeNull()
    expect(host.querySelector('button[data-project-id="repo-test"]')).toBeNull()
  })

  it('renders clear success, skipped, and failure status icons on batch result list items', async () => {
    const spotlightCtx = buildSpotlightCtx()
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={spotlightCtx}>
            <AgentFormattedMessage
              content={[
                '已通过安全队列完成任务【clean-merged-branches】：',
                '- `admin` (`feat/old-1`) · 已清理分支 feat/old-1',
                '- `admin` (`feat/old-2`) · 分支 feat/old-2 已清理或不存在',
                '- `admin` (`feat/wip`) · 当前正在检出 `feat/wip`，已安全跳过',
                '- `browserless-runner-go` (`master`) · 同步失败：无拉取权限',
              ].join('\n')}
            />
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    const items = Array.from(host.querySelectorAll('li'))
    expect(items).toHaveLength(4)
    expect(items[0]?.getAttribute('data-batch-status')).toBe('ok')
    expect(items[1]?.getAttribute('data-batch-status')).toBe('up_to_date')
    expect(items[2]?.getAttribute('data-batch-status')).toBe('warn')
    expect(items[3]?.getAttribute('data-batch-status')).toBe('fail')
    for (const li of items) {
      expect(li.querySelector('svg')).not.toBeNull()
    }
  })

  it('supports optional pilot first-5, live streaming stop button, and paused wave resume controls', async () => {
    const resolveApprovalCard = jest.fn(async () => {})
    const candidates = Array.from({ length: 7 }, (_, i) => ({
      id: `repo-${i + 1}`,
      repoId: `repo-${i + 1}`,
      name: `project-${i + 1}`,
      branch: 'master',
      originName: 'origin',
      operable: true,
    }))

    // 1. Pending card with >5 projects offers both Pilot first 5 and Run selected
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-batch-pilot"
                approvalCard={{
                  approval: {
                    id: 'app-batch-7',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'sync-default-branches' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'write',
                    summary: '分批执行：同步默认分支',
                    createdAt: Date.now(),
                    projectCandidates: candidates,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches' } }],
                  status: 'pending',
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    const pilotBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('先试跑前 5 项'))
    expect(pilotBtn).toBeDefined()
    await act(async () => {
      pilotBtn!.click()
    })
    expect(resolveApprovalCard).toHaveBeenCalledWith('msg-batch-pilot', true, {
      selectedIds: candidates.map((c) => c.id),
      pilotLimit: 5,
    })

    // 2. Live running phase shows streaming progress & Stop remaining button
    resolveApprovalCard.mockClear()
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-batch-pilot"
                approvalCard={{
                  approval: {
                    id: 'app-batch-7',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'sync-default-branches' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'write',
                    summary: '分批执行：同步默认分支',
                    createdAt: Date.now(),
                    projectCandidates: candidates,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches' } }],
                  status: 'pending',
                  projectResults: [{ ...candidates[0], status: 'succeeded', reasonMessage: '已同步' }],
                  batchProgress: { phase: 'running', completed: 1, total: 7, succeeded: 1, unresolved: 0 },
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('正在队列执行 1/7')
    const stopBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('停止剩余'))
    expect(stopBtn).toBeDefined()
    await act(async () => {
      stopBtn!.click()
    })
    expect(resolveApprovalCard).toHaveBeenCalledWith('msg-batch-pilot', true, { stop: true })

    // 3. Paused phase with >5 remaining shows both Continue next 5 and Continue all remaining
    resolveApprovalCard.mockClear()
    const remainingIds = ['repo-2', 'repo-3', 'repo-4', 'repo-5', 'repo-6', 'repo-7']
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-batch-pilot"
                approvalCard={{
                  approval: {
                    id: 'app-batch-7',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'sync-default-branches' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'write',
                    summary: '分批执行：同步默认分支',
                    createdAt: Date.now(),
                    projectCandidates: candidates,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'sync-default-branches' } }],
                  status: 'approved',
                  projectResults: [{ ...candidates[0], status: 'succeeded', reasonMessage: '已同步' }],
                  resultSummary: '- `project-1` (`master`) — 已同步',
                  batchProgress: {
                    phase: 'paused',
                    completed: 1,
                    total: 1,
                    succeeded: 1,
                    unresolved: 0,
                    pauseReason: 'pilot',
                    remainingCount: 6,
                    remainingRepoIds: remainingIds,
                  },
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('已完成试跑，还有 6 个项目待处理')
    const next5Btn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('继续下一批 (5)'))
    const continueAllBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('继续处理全部剩余 (6)'))
    expect(next5Btn).toBeDefined()
    expect(continueAllBtn).toBeDefined()
    await act(async () => {
      continueAllBtn!.click()
    })
    expect(resolveApprovalCard).toHaveBeenCalledWith('msg-batch-pilot', true, {
      selectedIds: candidates.map((c) => c.id),
      resumeRepoIds: remainingIds,
    })

    // 4. Helper accumulation & checkpoint parsing
    const merged = mergeBatchProjectResults(
      [{ id: 'r1', repoId: 'r1', name: 'a', branch: 'main', status: 'succeeded' }],
      [{ id: 'r2', repoId: 'r2', name: 'b', branch: 'main', status: 'failed', reasonMessage: 'timeout' }]
    )
    expect(merged).toHaveLength(2)
    expect(
      extractRemainingBatchCheckpoint({
        remainingCount: 2,
        remainingRepoIds: ['r3', 'r4'],
        interruptedByRateLimit: true,
      })
    ).toEqual({
      remainingCount: 2,
      remainingRepoIds: ['r3', 'r4'],
      pauseReason: 'rate_limited',
    })
  })

  it('defaults checklist selection to Tier 1 safe items, shows severity tier badges, and supports Layer 2 continuation', async () => {
    const report = {
      dryRun: true,
      succeededItems: [
        {
          itemId: 'item_safe_1',
          repoId: 'repo-admin',
          repoAlias: 'admin',
          branch: 'stash@{2}',
          severityTier: 1,
          defaultSelected: true,
          status: 'succeeded',
          reasonMessage: '来源分支已合并到主分支，可安全清理',
        },
        {
          itemId: 'item_warn_1',
          repoId: 'repo-admin',
          repoAlias: 'admin',
          branch: 'stash@{5}',
          severityTier: 2,
          defaultSelected: false,
          status: 'succeeded',
          reasonMessage: '已超过 300 天且落后 40 个提交，建议确认清理',
        },
      ],
      unresolvedItems: [
        {
          itemId: 'item_bad_1',
          repoId: 'repo-runner',
          repoAlias: 'browserless-runner-go',
          branch: 'master',
          severityTier: 3,
          defaultSelected: false,
          status: 'skipped',
          reasonMessage: '本地与远程分叉，需人工介入',
        },
      ],
    }
    const candidates = extractProjectCandidatesFromBatchReport(report)
    expect(candidates).toHaveLength(3)
    expect(candidates[0]?.severityTier).toBe(1)
    expect(candidates[0]?.defaultSelected).toBe(true)
    expect(candidates[0]?.itemIds).toEqual(['item_safe_1'])
    expect(candidates[1]?.severityTier).toBe(2)
    expect(candidates[1]?.defaultSelected).toBe(false)
    expect(candidates[1]?.id).toBe('repo-admin::t2')
    expect(candidates[2]?.severityTier).toBe(3)
    expect(candidates[2]?.operable).toBe(false)

    const resolveApprovalCard = jest.fn(async () => {})
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-tier-pending"
                approvalCard={{
                  approval: {
                    id: 'app-tier-1',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'clean-stale-stashes' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'destructive',
                    summary: '分批执行：清理过期或已合并暂存',
                    createdAt: Date.now(),
                    projectCandidates: candidates,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'clean-stale-stashes' } }],
                  status: 'pending',
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('第 1 层 · 低风险')
    expect(host.textContent).toContain('第 2 层 · 需确认')
    expect(host.textContent).toContain('第 3 层 · 高风险')
    // Only Tier 1 (1/2 operable) should be selected by default
    expect(host.textContent).toContain('1/2')

    // Destructive project batch cards with >5 distinct selected repos also offer Pilot first 5
    const sevenSafeRepos = Array.from({ length: 7 }, (_, i) => ({
      id: `stash-repo-${i}`,
      repoId: `stash-repo-${i}`,
      name: `stash-proj-${i}`,
      branch: 'stash@{0}',
      severityTier: 1 as const,
      defaultSelected: true,
      operable: true,
    }))
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-tier-destructive-pilot"
                approvalCard={{
                  approval: {
                    id: 'app-tier-pilot',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'clean-stale-stashes' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'destructive',
                    summary: '分批执行：清理过期或已合并暂存',
                    createdAt: Date.now(),
                    projectCandidates: sevenSafeRepos,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'clean-stale-stashes' } }],
                  status: 'pending',
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })
    expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent?.includes('先试跑前 5 项'))).toBe(true)

    // Restore original multi-tier card before clicking delete button
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-tier-pending"
                approvalCard={{
                  approval: {
                    id: 'app-tier-1',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'clean-stale-stashes' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'destructive',
                    summary: '分批执行：清理过期或已合并暂存',
                    createdAt: Date.now(),
                    projectCandidates: candidates,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'clean-stale-stashes' } }],
                  status: 'pending',
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    const runBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('删除'))
    await act(async () => {
      runBtn!.click()
    })
    expect(resolveApprovalCard).toHaveBeenCalledWith('msg-tier-pending', true, {
      selectedIds: ['repo-admin'],
    })

    // Once Tier 1 completes, Layer 2 continuation button appears for the unchecked Tier 2 item
    resolveApprovalCard.mockClear()
    await act(async () => {
      root.render(
        <LocaleProvider key="zh" initialLocale="zh">
          <SpotlightContext.Provider value={buildSpotlightCtx()}>
            <AgentContext.Provider value={buildAgentCtx({ resolveApprovalCard })}>
              <AgentApprovalBanner
                messageId="msg-tier-done"
                approvalCard={{
                  approval: {
                    id: 'app-tier-1',
                    tool: 'execute_workdesk_batch',
                    args: { taskId: 'clean-stale-stashes' },
                    commandPreview: 'execute_workdesk_batch()',
                    risk: 'destructive',
                    summary: '分批执行：清理过期或已合并暂存',
                    createdAt: Date.now(),
                    projectCandidates: candidates,
                  },
                  calls: [{ toolName: 'execute_workdesk_batch', parsedArgs: { taskId: 'clean-stale-stashes' } }],
                  status: 'approved',
                  selectedIds: ['repo-admin'],
                  projectResults: [{ ...candidates[0], status: 'succeeded', reasonMessage: '已删除暂存' }],
                  resultSummary: '- `admin` (`stash@{2}`) · 已清理暂存',
                  batchProgress: { phase: 'done', completed: 1, total: 1, succeeded: 1, unresolved: 0 },
                }}
              />
            </AgentContext.Provider>
          </SpotlightContext.Provider>
        </LocaleProvider>
      )
    })

    expect(host.textContent).toContain('第 1 层已完成 · 还有 1 项第 2 层待确认')
    const continueTier2Btn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('继续第 2 层 (1)'))
    expect(continueTier2Btn).toBeDefined()
    await act(async () => {
      continueTier2Btn!.click()
    })
    expect(resolveApprovalCard).toHaveBeenCalledWith('msg-tier-done', true, {
      selectedIds: ['repo-admin::t2'],
      resumeRepoIds: ['repo-admin'],
      resumeItemIds: ['item_warn_1'],
    })
  })

  it('renders GFM Markdown tables in AgentFormattedMessage with inline formatting, alignment, and escaped pipes', async () => {
    const markdown = [
      '现有 11 个分组概览：',
      '',
      '| 分组 | 说明 | 数量 |',
      '| :--- | :---: | ---: |',
      '| **后端微服务** | 含 `a\\|b` 架构 | 10 |',
      '| 独立工作树与实验 | 工作树与实验性仓库 | 2 |',
    ].join('\n')

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <AgentFormattedMessage content={markdown} />
        </LocaleProvider>
      )
    })

    const table = host.querySelector('table')
    expect(table).not.toBeNull()
    const headers = Array.from(table!.querySelectorAll<HTMLTableCellElement>('thead th'))
    expect(headers.map((th) => th.textContent?.trim())).toEqual(['分组', '说明', '数量'])
    expect(headers.map((th) => th.style.textAlign)).toEqual(['left', 'center', 'right'])

    const rows = Array.from(table!.querySelectorAll('tbody tr'))
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelector('strong')?.textContent).toBe('后端微服务')
    expect(rows[0].querySelector('code')?.textContent).toBe('a|b')
    expect(rows[0].querySelectorAll('td')[2]?.style.textAlign).toBe('right')
    expect(rows[0].querySelectorAll('td')[2]?.textContent?.trim()).toBe('10')
    expect(rows[1].querySelectorAll('td')[0]?.textContent?.trim()).toBe('独立工作树与实验')
  })
})
