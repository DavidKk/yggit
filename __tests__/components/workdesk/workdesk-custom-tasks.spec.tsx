/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { SkillEditor } from '@/components/git/agent/settings/SkillEditor'
import { WorkdeskProgramTaskDetailEditor } from '@/components/git/agent/settings/WorkdeskProgramTaskDetailEditor'
import { WorkdeskRuleDetailEditor } from '@/components/git/agent/settings/WorkdeskRuleDetailEditor'
import { WorkdeskSettingsSection } from '@/components/git/agent/settings/WorkdeskSettingsSection'
import { projectAgentTasksToCards, projectAgentTaskToCard } from '@/components/workdesk/useWorkdeskAgentTasks'
import { WorkdeskBoard } from '@/components/workdesk/WorkdeskBoard'
import { WorkdeskTaskDetailView } from '@/components/workdesk/WorkdeskTaskDetailView'
import { WorkdeskTopActions } from '@/components/workdesk/WorkdeskTopActions'
import { quoteCreateWorkdeskSkillToAgent } from '@/lib/agent/agent-quote'
import { executeClientOrMcpTool } from '@/lib/agent/client-tool-handlers'
import { navigateToPreviousPage } from '@/lib/navigation/detail-return'
import { matchesAwarenessScope, mergeSkillsWithWorkdeskTasks } from '@/lib/skills/awareness'
import type { SkillDescriptor } from '@/lib/skills/types'
import { evaluateAgentTaskAgainstDelta, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { clearIgnoredWorkdeskTargets, isWorkdeskTargetIgnored, resetIgnoredWorkdeskTargetsCache, setWorkdeskProjectMark } from '@/lib/workdesk/ignored-targets'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockConfirm = jest.fn()
const mockCreateTask = jest.fn()
const mockUpdateTask = jest.fn()
const mockDeleteTask = jest.fn()
const mockRunTask = jest.fn()
const mockSaveSkill = jest.fn()
const mockDeleteSkill = jest.fn()
let mockSkills: SkillDescriptor[] = []
let mockAgentTasks: WorkdeskAgentTask[] = []

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const mockGetProjects = jest.fn(async () => ({ projects: [] as Array<{ id: string; name: string; label?: string; local: boolean; localPath: string; httpsUrl: string }> }))

jest.mock('@/lib/git/driver', () => ({
  useModeHref: () => (path: string) => path,
  getDriverMode: () => 'local',
  getGitDriver: () => ({ mode: 'local', getProjects: mockGetProjects }),
}))

jest.mock('@/components/confirm/ConfirmProvider', () => ({
  useConfirm: () => mockConfirm,
  useOptionalConfirm: () => null,
}))

jest.mock('@/components/git/agent/settings/SkillMarkdownComposer', () => ({
  SkillMarkdownComposer: ({ value, onChange, readOnly }: { value: string; onChange: (next: string) => void; readOnly?: boolean }) => (
    <div data-testid="skill-preview" data-readonly={readOnly ? 'true' : 'false'}>
      <textarea value={value} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} />
    </div>
  ),
}))

jest.mock('@/lib/skills/storage', () => {
  const actual = jest.requireActual('@/lib/skills/storage')
  return {
    listSkills: jest.fn(async () => mockSkills),
    subscribeSkills: jest.fn(() => () => {}),
    saveSkill: (...args: unknown[]) => mockSaveSkill(...args),
    deleteSkill: (...args: unknown[]) => mockDeleteSkill(...args),
    toggleSkill: jest.fn(async () => {}),
    resetPresetSkill: jest.fn(async () => null),
    isReadOnlySystemSkill: actual.isReadOnlySystemSkill,
  }
})

jest.mock('@/lib/workdesk/agent-tasks-client', () => {
  const actual = jest.requireActual('@/lib/workdesk/agent-tasks-client')
  return {
    ...actual,
    fetchWorkdeskAgentTasks: jest.fn(async () => mockAgentTasks),
    createWorkdeskAgentTaskUi: (...args: unknown[]) => mockCreateTask(...args),
  }
})

jest.mock('@/components/workdesk/useWorkdeskAgentTasks', () => {
  const actual = jest.requireActual('@/components/workdesk/useWorkdeskAgentTasks')
  return {
    ...actual,
    useWorkdeskAgentTasks: () => ({
      agentTasks: mockAgentTasks,
      agentCards: actual.projectAgentTasksToCards(mockAgentTasks),
      agentItemsMap: actual.projectAgentTasksToItemsMap(mockAgentTasks),
      loading: false,
      createTask: mockCreateTask,
      updateTask: mockUpdateTask,
      deleteTask: mockDeleteTask,
      runTask: mockRunTask,
    }),
  }
})

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en', preference: 'en', ready: true, setLocale: jest.fn(), t: (k: string) => k }),
  useT: () => (key: string, params?: Record<string, unknown>) => (params ? Object.entries(params).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), key) : key),
}))

jest.mock('@/components/notification/useNotification', () => ({
  useNotification: () => ({
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  }),
}))

jest.mock('@/components/git/agent/settings/SettingsSectionCard', () => ({
  SettingsSectionCard: ({
    title,
    description,
    titleAction,
    children,
  }: {
    title: React.ReactNode
    description?: string
    titleAction?: React.ReactNode
    children: React.ReactNode
  }) => (
    <section>
      <div>
        <div>{title}</div>
        <div>{titleAction}</div>
      </div>
      {description && <p>{description}</p>}
      {children}
    </section>
  ),
}))

jest.mock('@/components/sk', () => ({
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Spinner: ({ className }: { className?: string }) => <span data-testid="spinner" className={className} />,
  SegmentedNav: ({ items, value, onChange }: { items: ReadonlyArray<{ id: string; label: string }>; value: string; onChange: (id: string) => void }) => (
    <div role="tablist">
      {items.map((item) => (
        <button key={item.id} type="button" role="tab" aria-selected={value === item.id} data-nav-id={item.id} onClick={() => onChange(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
  Form: ({ children, onSubmit, className }: React.ComponentProps<'form'>) => (
    <form onSubmit={onSubmit} className={className}>
      {children}
    </form>
  ),
  FormActions: ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={className}>{children}</div>,
  FormField: ({ label, description, children }: { label?: React.ReactNode; description?: React.ReactNode; children: React.ReactNode }) => (
    <div>
      {label && <label>{label}</label>}
      {description && <p>{description}</p>}
      {children}
    </div>
  ),
  TagInput: ({ value, onChange, placeholder, id }: { value: string[]; onChange: (next: string[]) => void; placeholder?: string; id?: string }) => (
    <div data-testid={`tag-input-${id}`}>
      {value.map((tag) => (
        <span key={tag}>{tag}</span>
      ))}
      <input
        id={id}
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.currentTarget.value.trim()) {
            e.preventDefault()
            onChange([...value, e.currentTarget.value.trim()])
            e.currentTarget.value = ''
          }
        }}
      />
    </div>
  ),
  NumberSliderInput: ({ value, onValueChange, id }: { value: number; onValueChange: (val: number) => void; id?: string }) => (
    <input id={id} type="number" data-testid="number-slider-input" value={value} onChange={(e) => onValueChange(Number(e.target.value))} />
  ),
  PasswordInput: (props: React.ComponentProps<'input'>) => <input type="password" {...props} />,
  ScrollArea: ({ children, scrollClassName, scrollRef, scrollProps }: any) => (
    <div ref={scrollRef} className={scrollClassName} {...scrollProps}>
      {children}
    </div>
  ),
  Select: ({ value, options, onChange, 'data-testid': testId, 'aria-label': ariaLabel }: any) => (
    <button type="button" data-testid={testId} aria-label={ariaLabel} onClick={() => onChange?.(options?.[1]?.value || value)}>
      {options?.find((o: any) => o.value === value)?.label || value}
    </button>
  ),
  Modal: ({ open, children, footer }: any) =>
    open ? (
      <div role="dialog">
        {children}
        {footer}
      </div>
    ) : null,
  Tooltip: ({ content, children }: { content?: React.ReactNode; children: React.ReactNode }) => (
    <span data-tooltip={typeof content === 'string' ? content : undefined}>{children}</span>
  ),
  Button: ({
    children,
    onClick,
    disabled,
    loading,
    type = 'button',
    title,
    tooltip,
    size,
    'aria-label': ariaLabel,
    'data-testid': testId,
  }: {
    children: React.ReactNode
    onClick?: () => void
    disabled?: boolean
    loading?: boolean
    type?: 'button' | 'submit'
    title?: string
    tooltip?: string
    size?: string
    'aria-label'?: string
    'data-testid'?: string
  }) => (
    <button
      type={type}
      onClick={onClick}
      disabled={Boolean(disabled || loading)}
      data-loading={loading ? 'true' : undefined}
      title={title}
      data-tooltip={tooltip}
      data-size={size}
      aria-label={ariaLabel}
      data-testid={testId}
    >
      {children}
    </button>
  ),
  SwitchToggle: ({
    checked,
    disabled,
    onCheckedChange,
    'aria-label': ariaLabel,
    'data-testid': testId,
  }: {
    checked: boolean
    disabled?: boolean
    onCheckedChange: (next: boolean) => void
    'aria-label'?: string
    'data-testid'?: string
  }) => <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onCheckedChange(e.target.checked)} aria-label={ariaLabel} data-testid={testId} />,
  TextInput: ({
    value,
    onChange,
    placeholder,
    required,
    type = 'text',
    'data-testid': testId,
  }: {
    value?: string
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
    placeholder?: string
    required?: boolean
    type?: string
    'data-testid'?: string
  }) => <input type={type} value={value} onChange={onChange} placeholder={placeholder} required={required} data-testid={testId} />,
  Textarea: ({
    value,
    onChange,
    placeholder,
    required,
  }: {
    value?: string
    onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
    placeholder?: string
    required?: boolean
  }) => <textarea value={value} onChange={onChange} placeholder={placeholder} required={required} />,
}))

describe('Integrated Skills <-> Workdesk Settings, Delete Guard, and Board Separation', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    mockPush.mockReset()
    mockReplace.mockReset()
    mockConfirm.mockReset()
    mockSaveSkill.mockReset().mockResolvedValue(undefined)
    mockDeleteSkill.mockReset().mockResolvedValue(undefined)
    mockCreateTask.mockReset().mockResolvedValue({
      id: 'agent_task_1',
      source: 'agent',
      skillId: 'skill_custom_payments',
      title: 'Payment Migration Guard',
      description: 'desc',
      instruction: 'inst',
      category: 'review',
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
    } satisfies WorkdeskAgentTask)
    mockUpdateTask.mockReset().mockResolvedValue({} as WorkdeskAgentTask)
    mockDeleteTask.mockReset().mockResolvedValue(undefined)
    mockRunTask.mockReset().mockResolvedValue({ task: {} as WorkdeskAgentTask, matches: [] })

    mockSkills = [
      {
        id: 'skill_custom_payments',
        name: 'Payment Migration Guard',
        description: 'Watch payment and migration files',
        source: { type: 'local', uri: 'agent://skills/skill_custom_payments' },
        content: '# Payment Migration Guard',
        compactHint: 'Flag risky changes in src/payment/ and migrations/.',
        awarenessEnabled: true,
        enabled: true,
        trusted: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'skill_chat_only',
        name: 'Chat Only Commit Linter',
        description: 'Standard chat skill without awareness opt-in',
        source: { type: 'local', uri: 'local://chat-only' },
        content: '# Chat Only Commit Linter',
        awarenessEnabled: false,
        enabled: true,
        trusted: true,
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'builtin_sensitive_path_awareness',
        presetId: 'builtin_sensitive_path_awareness',
        name: 'Sensitive Directory Delta Briefing',
        description: 'Watch high-risk directories',
        source: { type: 'builtin', uri: 'builtin://skills/sensitive-path-awareness' },
        content: '# Sensitive Directory Delta Briefing',
        compactHint: 'Highlight auth and payment paths.',
        awarenessEnabled: true,
        enabled: true,
        trusted: true,
        createdAt: 2,
        updatedAt: 2,
      },
    ]

    mockAgentTasks = [
      {
        id: 'agent_builtin_sensitive_path_awareness',
        source: 'agent',
        origin: 'preset',
        skillId: 'builtin_sensitive_path_awareness',
        presetId: 'builtin_sensitive_path_awareness',
        title: 'Sensitive Directory Delta Briefing',
        description: 'Watch high-risk directories',
        instruction: 'Highlight auth and payment paths.',
        category: 'review',
        events: ['revisit', 'rewrite'],
        enabled: true,
        createdAt: 2,
        updatedAt: 2,
      },
    ]
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('opens unified Task Settings popover from WorkdeskTopActions, filters & toggles Watch Rules, and navigates to /settings/workdesk', async () => {
    mockSkills = [
      {
        id: 'skill_sync_watch',
        name: 'Sync Watch Skill',
        description: 'Detects upstream sync risks',
        source: { type: 'local', uri: 'local://skills/sync-watch' },
        content: '# Sync Watch',
        awarenessEnabled: true,
        enabled: true,
        trusted: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ]
    mockAgentTasks = [
      {
        id: 'agent_task_sync',
        skillId: 'skill_sync_watch',
        source: 'agent',
        origin: 'user',
        title: 'Sync Watch Skill',
        description: 'Detects upstream sync risks',
        instruction: 'Detects upstream sync risks',
        category: 'merge',
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ]

    act(() => {
      root.render(<WorkdeskTopActions />)
    })

    const settingsLink = host.querySelector('[data-testid="workdesk-program-tasks-btn"]') as HTMLAnchorElement | null
    expect(settingsLink).not.toBeNull()
    expect(settingsLink?.textContent).toContain('workdesk.programTasks.settingsBtn')
    expect(settingsLink?.getAttribute('href')).toContain('/settings/workdesk')

    // Unified Settings page renders both Program Tasks (with Recommended Preset) and Watch Rule toggles
    await act(async () => {
      root.render(<WorkdeskSettingsSection />)
    })

    const watchToggle = host.querySelector('[data-testid="workdesk-watch-toggle-skill_sync_watch"]') as HTMLInputElement | null
    expect(watchToggle).not.toBeNull()
    expect(watchToggle?.checked).toBe(true)
    await act(async () => {
      watchToggle?.click()
    })
    expect(mockUpdateTask).toHaveBeenCalledWith('agent_task_sync', { enabled: false })

    // 4-tier automation intensity presets (matches /settings/menus): conservative, balanced, autonomous (with confirm), and manual
    const conservativeCard = host.querySelector('[data-testid="workdesk-automation-preset-conservative"]') as HTMLButtonElement | null
    const balancedCard = host.querySelector('[data-testid="workdesk-automation-preset-balanced"]') as HTMLButtonElement | null
    const autonomousCard = host.querySelector('[data-testid="workdesk-automation-preset-autonomous"]') as HTMLButtonElement | null
    const manualCard = host.querySelector('[data-testid="workdesk-automation-preset-manual"]') as HTMLButtonElement | null
    expect(conservativeCard).not.toBeNull()
    expect(balancedCard).not.toBeNull()
    expect(autonomousCard).not.toBeNull()
    expect(manualCard).not.toBeNull()

    await act(async () => {
      conservativeCard?.click()
    })
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.v1')).toContain('sync-default-branches')

    await act(async () => {
      balancedCard?.click()
    })
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.v1')).toContain('"clean-stale-stashes":"safe_and_warn"')

    // Switching to Full Auto requires secondary risk confirmation modal
    await act(async () => {
      autonomousCard?.click()
    })
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.v1')).not.toContain('merge-diverged-branches')
    const confirmFullAutoBtn = host.querySelector('[data-testid="workdesk-autonomous-confirm-btn"]') as HTMLButtonElement | null
    expect(confirmFullAutoBtn).not.toBeNull()
    await act(async () => {
      confirmFullAutoBtn?.click()
    })
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.v1')).toContain('"merge-diverged-branches":"all"')
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.watch.v1')).toContain('agent_task_sync')

    await act(async () => {
      manualCard?.click()
    })
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.v1')).toBeNull()
    expect(window.localStorage.getItem('yggit.workdesk.automation_policy.watch.v1')).toBeNull()
  })

  it('integrates Skills directly in WorkdeskSettingsSection without NL input box and manages toggles + triggers there', async () => {
    await act(async () => {
      root.render(<WorkdeskSettingsSection />)
    })

    // Header right action uses Icon + Button + Tooltip; Manage Skills is placed cleanly in the bottom footer
    const addViaAgentBtn = host.querySelector('[data-testid="workdesk-add-via-agent-btn"]') as HTMLButtonElement | null
    expect(addViaAgentBtn?.getAttribute('data-size')).toBe('icon')
    expect(host.querySelector('[data-tooltip="workdesk.customTasks.addViaAgentBtn"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="workdesk-manage-skills-btn"]')?.getAttribute('data-size')).toBe('sm')

    // Clicking Add via Agent quotes the built-in Skill authoring meta-Skill as an immutable AgentReference
    const capturedAgentEvents: CustomEvent[] = []
    const captureEvent = (event: Event) => capturedAgentEvents.push(event as CustomEvent)
    window.addEventListener('yggit:agent_open', captureEvent)
    await act(async () => {
      addViaAgentBtn?.click()
    })
    expect(capturedAgentEvents).toHaveLength(1)
    expect(capturedAgentEvents[0]?.detail?.reference).toEqual(
      expect.objectContaining({
        kind: 'skill',
        skillId: 'builtin_yggit_skill_authoring',
        title: 'Yggit Skill Authoring Guide',
        context: expect.stringContaining('workdesk.customTasks.agentCreatePrompt'),
      })
    )
    quoteCreateWorkdeskSkillToAgent()
    window.removeEventListener('yggit:agent_open', captureEvent)
    expect(capturedAgentEvents[1]?.detail?.reference).toEqual(
      expect.objectContaining({
        kind: 'skill',
        skillId: 'builtin_yggit_skill_authoring',
        title: 'Yggit Skill Authoring Guide',
        context: expect.stringContaining('create_skill'),
      })
    )

    // Pure list: no NL input box, no inline edit form, no per-row Run/Configure buttons; clicking title enters detail route
    expect(host.querySelector('input[placeholder="workdesk.customTasks.quickInputPlaceholder"]')).toBeNull()
    expect(host.querySelector('form')).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-skill-config-btn-builtin_sensitive_path_awareness"]')).toBeNull()
    const detailLink = host.querySelector('[data-testid="workdesk-skill-row-builtin_sensitive_path_awareness"] a') as HTMLAnchorElement | null
    expect(detailLink?.getAttribute('href')).toBe('/settings/workdesk/builtin_sensitive_path_awareness')
    expect(host.textContent).toContain('Payment Migration Guard')
    expect(host.textContent).toContain('Sensitive Directory Delta Briefing')
    expect(host.textContent).not.toContain('Chat Only Commit Linter')
    expect(host.textContent).toContain('workdesk.customTasks.allReposBadge')

    // Toggle ON a Skill that was not yet active on Workdesk -> binds via skillId
    const toggleOffSkill = host.querySelector('input[aria-label="Toggle Workdesk for Payment Migration Guard"]') as HTMLInputElement | null
    expect(toggleOffSkill).not.toBeNull()
    expect(toggleOffSkill?.checked).toBe(false)
    await act(async () => {
      toggleOffSkill?.click()
    })
    expect(mockCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        skillId: 'skill_custom_payments',
        enabled: true,
      })
    )

    // Toggle OFF an active Workdesk Skill
    const toggleOnSkill = host.querySelector('input[aria-label="Toggle Workdesk for Sensitive Directory Delta Briefing"]') as HTMLInputElement | null
    expect(toggleOnSkill?.checked).toBe(true)
    await act(async () => {
      toggleOnSkill?.click()
    })
    expect(mockUpdateTask).toHaveBeenCalledWith('agent_builtin_sensitive_path_awareness', { enabled: false })

    // Dedicated detail page (/settings/workdesk/[id]) edits lane, trigger timings, separate TagInput rows, and NumberSliderInput
    await act(async () => {
      root.render(<WorkdeskRuleDetailEditor targetId="builtin_sensitive_path_awareness" />)
    })
    expect(host.querySelector('[data-testid="tag-input-workdesk-rule-repo"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="tag-input-workdesk-rule-branch"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="tag-input-workdesk-rule-path"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="number-slider-input"]')).not.toBeNull()
    expect(host.textContent).toContain('workdesk.customTasks.fieldInstructionDesc')
    const syncTriggerBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('workdesk.awareness.eventSync'))
    expect(syncTriggerBtn).toBeDefined()
    await act(async () => {
      syncTriggerBtn?.click()
    })
    const detailForm = host.querySelector('form')
    await act(async () => {
      detailForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(mockUpdateTask).toHaveBeenCalledWith(
      'agent_builtin_sensitive_path_awareness',
      expect.objectContaining({
        skillId: 'builtin_sensitive_path_awareness',
        events: ['revisit', 'rewrite', 'sync'],
      })
    )

    // Bottom "Back to List" navigates explicitly to /settings/workdesk, distinct from top header return-to-previous
    const backToListBtn = host.querySelector('[data-testid="workdesk-detail-back-to-list-btn"]') as HTMLButtonElement | null
    expect(backToListBtn).not.toBeNull()
    await act(async () => {
      backToListBtn?.click()
    })
    expect(mockReplace).toHaveBeenCalledWith('/settings/workdesk')

    mockPush.mockClear()
    mockBack.mockClear()
    navigateToPreviousPage({
      router: { push: mockPush, replace: mockReplace, back: mockBack },
      searchParams: new URLSearchParams('returnTo=%2Flocal%2Fworkdesk%2Ftasks%2Fagent_builtin_sensitive_path_awareness'),
      fallbackHref: '/local/settings/workdesk',
    })
    expect(mockPush).toHaveBeenCalledWith('/local/workdesk/tasks/agent_builtin_sensitive_path_awareness')

    // Merging Workdesk bindings into Skills suppresses disabled tasks and applies Workdesk trigger timings
    const mergedEnabled = mergeSkillsWithWorkdeskTasks(mockSkills, mockAgentTasks)
    expect(mergedEnabled.find((s) => s.id === 'builtin_sensitive_path_awareness')?.awareness?.scope?.events).toEqual(['revisit', 'rewrite'])
    const mergedDisabled = mergeSkillsWithWorkdeskTasks(mockSkills, [{ ...mockAgentTasks[0], enabled: false }])
    expect(mergedDisabled.find((s) => s.id === 'builtin_sensitive_path_awareness')?.awareness).toBeUndefined()
  })

  it('removes trigger timing section from SkillEditor and confirms impact before deleting an active Workdesk Skill', async () => {
    await act(async () => {
      root.render(<SkillEditor skillId="builtin_sensitive_path_awareness" />)
    })

    // Trigger timing / Workdesk awareness section is no longer inside SkillEditor; bottom Back to List returns to /settings/skills
    expect(host.querySelector('[data-testid="skill-awareness-section"]')).toBeNull()
    expect(host.textContent).toContain('workdesk.customTasks.workdeskActiveBadge')
    const skillBackToListBtn = host.querySelector('[data-testid="skill-detail-back-to-list-btn"]') as HTMLButtonElement | null
    expect(skillBackToListBtn).not.toBeNull()
    await act(async () => {
      skillBackToListBtn?.click()
    })
    expect(mockReplace).toHaveBeenCalledWith('/settings/skills')

    // Toggling off Proactive Awareness on an active Workdesk Skill confirms impact and disables Workdesk watch rule
    const awarenessSwitch = host.querySelector('[data-testid="skill-awareness-optin-toggle"]') as HTMLInputElement | null
    expect(awarenessSwitch).not.toBeNull()
    expect(awarenessSwitch?.checked).toBe(true)
    act(() => {
      awarenessSwitch?.click()
    })
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'workdesk.customTasks.skillAwarenessToggleLabel',
      })
    )
    const disableAwarenessConfirm = mockConfirm.mock.calls[0][0] as { onConfirm: () => Promise<void> }
    await act(async () => {
      await disableAwarenessConfirm.onConfirm()
    })
    expect(mockUpdateTask).toHaveBeenCalledWith('agent_builtin_sensitive_path_awareness', { enabled: false })
    expect(mockSaveSkill).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'builtin_sensitive_path_awareness',
        awarenessEnabled: false,
      })
    )

    // Turning ON Proactive Awareness on a standard Chat Skill persists awarenessEnabled: true so it appears in Workdesk
    mockSaveSkill.mockClear()
    await act(async () => {
      root.render(<SkillEditor skillId="skill_chat_only" />)
    })
    const chatAwarenessSwitch = host.querySelector('[data-testid="skill-awareness-optin-toggle"]') as HTMLInputElement | null
    expect(chatAwarenessSwitch?.checked).toBe(false)
    await act(async () => {
      chatAwarenessSwitch?.click()
    })
    expect(mockSaveSkill).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'skill_chat_only',
        awarenessEnabled: true,
      })
    )

    // Reload active skill before testing Delete guard
    mockConfirm.mockClear()
    await act(async () => {
      root.render(<SkillEditor skillId="builtin_sensitive_path_awareness" />)
    })

    // Deleting an active Workdesk Skill warns about Workdesk task impact and removes linked task on confirm
    const deleteBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('gitAgent.modelDeleteBtn'))
    expect(deleteBtn).toBeDefined()
    act(() => {
      deleteBtn?.click()
    })
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'workdesk.customTasks.deleteSkillImpactTitle',
      })
    )
    const confirmArgs = mockConfirm.mock.calls[0][0] as { onConfirm: () => Promise<void> }
    await act(async () => {
      await confirmArgs.onConfirm()
    })
    expect(mockDeleteTask).toHaveBeenCalledWith('agent_builtin_sensitive_path_awareness')
    expect(mockDeleteSkill).toHaveBeenCalledWith('builtin_sensitive_path_awareness')
  })

  it('renders builtin_yggit_skill_authoring in read-only mode in SkillEditor without edit or delete actions', async () => {
    const authoringSkill = jest.requireActual('@/lib/skills/presets').PRESET_SKILL_BY_ID.get('builtin_yggit_skill_authoring')
    expect(authoringSkill).toBeDefined()
    mockSkills = [authoringSkill]

    await act(async () => {
      root.render(<SkillEditor skillId="builtin_yggit_skill_authoring" />)
    })

    expect(host.querySelector('[data-testid="skill-readonly-notice"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="skill-preview"]')?.getAttribute('data-readonly')).toBe('true')
    expect(host.querySelector('[data-testid="skill-awareness-optin-toggle"]')).toBeNull()
    expect(host.textContent).toContain('gitAgent.skillsBadgeReadOnly')
    expect(host.textContent).not.toContain('common.save')
    expect(host.textContent).not.toContain('gitAgent.modelDeleteBtn')
    const headerToggle = host.querySelector('input[aria-label="Toggle Yggit Skill Authoring Guide"]') as HTMLInputElement | null
    expect(headerToggle?.disabled).toBe(true)
  })

  it('lets Agent create Skills directly into Skills catalog via create_skill tool and separates Skill vs Program cards on WorkdeskBoard', async () => {
    const toolRes = await executeClientOrMcpTool('create_skill', {
      name: 'Watch Hotfix Changes',
      description: 'Alert on hotfix/* branches',
      instruction: 'Check hotfix/* branches for blocking changes.',
      enableOnWorkdesk: true,
      category: 'merge',
      events: ['revisit', 'sync'],
      branchFilter: ['hotfix/*'],
    })
    expect(toolRes?.ok).toBe(true)
    expect(mockSaveSkill).toHaveBeenCalledWith(expect.objectContaining({ name: 'Watch Hotfix Changes', awarenessEnabled: true }))
    expect(mockCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Watch Hotfix Changes',
        category: 'merge',
        events: ['revisit', 'sync'],
        branchFilter: ['hotfix/*'],
      })
    )

    jest.useFakeTimers()
    mockAgentTasks = [
      {
        id: 'agent_task_existing',
        source: 'agent',
        origin: 'user',
        skillId: 'skill_custom_payments',
        title: 'Watch release migrations',
        description: 'Watch release migrations desc',
        instruction: 'Highlight migrations in release branches',
        category: 'merge',
        branchFilter: ['release/*'],
        pathFilter: ['migrations/'],
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ]

    const projected = projectAgentTasksToCards(mockAgentTasks)
    expect(projected).toHaveLength(1)
    expect(projected[0]).toMatchObject({ id: 'agent_task_existing', categoryId: 'merge', categorySource: 'agent', allProjects: true, projectCount: 0 })

    const projectedWithTotal = projectAgentTaskToCard(mockAgentTasks[0], { totalProjectCount: 8 })
    expect(projectedWithTotal).toMatchObject({ allProjects: true, projectCount: 8 })

    // Empty / whitespace repoFilter matches ALL repositories in both delta evaluation and awareness scope matching
    const multiRepoMatches = evaluateAgentTaskAgainstDelta({ ...mockAgentTasks[0], repoFilter: ['  '], branchFilter: [] }, null, {
      version: 1,
      lastChecked: 1,
      cards: [],
      findings: [],
      items: [
        {
          id: 'i1',
          cardId: 'c1',
          repoId: 'repo-alpha',
          repoAlias: 'alpha-service',
          name: 'release/v1',
          summary: 'risky delta',
          state: 'warn',
          findingIds: [],
          paths: ['migrations/001.sql'],
        },
        {
          id: 'i2',
          cardId: 'c2',
          repoId: 'repo-beta',
          repoAlias: 'beta-web',
          name: 'release/v2',
          summary: 'another risk',
          state: 'bad',
          findingIds: [],
          paths: ['migrations/002.sql'],
        },
      ],
    })
    expect(multiRepoMatches.map((m) => m.repoAlias)).toEqual(['beta-web', 'alpha-service'])
    expect(
      matchesAwarenessScope(
        {
          ...mockSkills[0],
          awareness: { alwaysInclude: false, priority: 1, scope: { repos: ['  '], branches: [] } },
        },
        { repoAlias: 'any-repo-name', repoKey: '/tmp/any-repo-name' }
      )
    ).toBe(true)

    act(() => {
      root.render(
        <WorkdeskBoard
          initialCards={[
            {
              id: 'merge-diverged-branches',
              groupKey: 'merge:diverged',
              title: 'Merge Diverged Branches',
              summary: 'Deterministic merge rule',
              scope: '2 个项目',
              iconName: 'LuGitMerge',
              categoryId: 'merge',
              categorySource: 'rule',
              state: 'prepared',
              itemIds: [],
              createdAt: 1,
              updatedAt: 1,
            },
          ]}
        />
      )
    })

    // Dedicated full-width borderless top toolbar row hosts Watch Rules button; 4 lanes separate program cards vs Skill Watch cards
    const topActionsRow = host.querySelector('[data-testid="workdesk-top-actions-row"]')
    expect(topActionsRow).not.toBeNull()
    expect(topActionsRow?.className).toContain('w-full')
    expect(topActionsRow?.className).not.toContain('max-w-[1260px]')
    expect(topActionsRow?.className).not.toContain('border')
    expect(topActionsRow?.querySelector('[data-testid="workdesk-program-tasks-btn"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="workdesk-card-wrapper-merge-diverged-branches"]')?.getAttribute('data-card-source')).toBe('rule')
    expect(host.querySelector('[data-testid="workdesk-lane-agent-divider-merge"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="workdesk-lane-agent-group-merge"] [data-testid="workdesk-card-wrapper-agent_task_existing"]')?.getAttribute('data-card-source')).toBe(
      'agent'
    )

    const cardLink = host.querySelector('[data-testid="workdesk-card-wrapper-agent_task_existing"] a[role="button"]') as HTMLElement | null
    expect(cardLink).not.toBeNull()
    expect(cardLink?.className).toContain('border-dashed')

    // When a watch task has matched items/results, its border switches from dashed to solid while keeping the green accent palette
    mockAgentTasks = [
      {
        ...mockAgentTasks[0],
        lastResults: [
          {
            matchedAt: 10,
            repoKey: 'repo-alpha',
            repoAlias: 'alpha',
            branch: 'release/v1',
            severity: 'warning',
            summary: 'Matched migration change',
          },
        ],
      },
    ]
    act(() => {
      root.render(<WorkdeskBoard initialCards={[]} />)
    })
    const matchedCardLink = host.querySelector('[data-testid="workdesk-card-wrapper-agent_task_existing"] a[role="button"]') as HTMLElement | null
    expect(matchedCardLink).not.toBeNull()
    expect(matchedCardLink?.className).toContain('border-solid')
    expect(matchedCardLink?.className).toContain('bg-[color-mix(in_oklab,var(--accent)_6%,var(--panel))]')
    expect(matchedCardLink?.className).not.toContain('bg-accent/')
    expect(matchedCardLink?.className).not.toContain('border-fail')
    expect(matchedCardLink?.className).not.toContain('border-dashed')

    // Restore clean no-match card and verify click expansion
    mockAgentTasks = [{ ...mockAgentTasks[0], lastResults: undefined }]
    act(() => {
      root.render(<WorkdeskBoard initialCards={[]} />)
    })
    const clickTarget = host.querySelector('[data-testid="workdesk-card-wrapper-agent_task_existing"] a[role="button"]') as HTMLElement | null

    await act(async () => {
      clickTarget?.click()
      jest.advanceTimersByTime(400)
    })

    expect(mockPush).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="workdesk-detail-close-btn"]')).not.toBeNull()
    expect(host.textContent).toContain('Highlight migrations in release branches')
    jest.useRealTimers()

    // Direct route detail rendering resolves agent task & allows running check immediately
    await act(async () => {
      root.render(<WorkdeskTaskDetailView taskId="agent_task_existing" enableWebMcp={false} />)
    })
    expect(host.textContent).toContain('Watch release migrations')
    const runNowButtons = Array.from(host.querySelectorAll('button')).filter((b) => b.textContent?.includes('workdesk.customTasks.runBtn'))
    expect(runNowButtons.length).toBeGreaterThan(0)
    await act(async () => {
      runNowButtons[0]?.click()
    })
    expect(mockRunTask).toHaveBeenCalledWith('agent_task_existing')
  })

  it('does not leak unrelated project/branch items into an empty agent watch detail view and renders concise problem & risk summary', async () => {
    mockAgentTasks = [
      {
        id: 'agent_task_empty_watch',
        source: 'agent',
        origin: 'preset',
        title: 'Silent Regression Check',
        description: 'Compare commit message against unpushed diffs to catch silent threshold changes.',
        instruction: 'Flag refactor commits that change timeouts, TTLs, or concurrency guards.',
        category: 'standard',
        events: ['revisit'],
        enabled: true,
        lastRunStatus: 'no_model',
        lastRunMessage: 'Server model required',
        lastResults: [],
        createdAt: 100,
        updatedAt: 100,
      },
    ]

    await act(async () => {
      root.render(
        <WorkdeskTaskDetailView
          taskId="agent_task_empty_watch"
          initialCard={projectAgentTaskToCard(mockAgentTasks[0])}
          initialItems={[
            {
              id: 'unrelated_sync_test',
              cardId: 'sync-default-branches',
              repoId: 'test_repo_id',
              repoAlias: 'test',
              name: 'main',
              summary: 'Unrelated sync test finding',
              state: 'warn',
              findingIds: [],
            },
          ]}
          enableWebMcp={false}
        />
      )
    })

    expect(host.textContent).not.toContain('workdesk.detail.targetProject')
    expect(host.textContent).not.toContain('workdesk.detail.problemBranch')
    expect(host.textContent).not.toContain('Unrelated sync test finding')
    expect(host.textContent).toContain('workdesk.customTasks.statusNoModel')
    expect(host.textContent).toContain('workdesk.detail.problemDesc')
    expect(host.textContent).toContain('workdesk.detail.riskTitle')
    expect(host.textContent).toContain('Compare commit message against unpushed diffs to catch silent threshold changes.')
    expect(host.textContent).toContain('Flag refactor commits that change timeouts, TTLs, or concurrency guards.')
  })

  it('toggles deterministic program tasks via WorkdeskSettingsSection and updates WorkdeskBoard reactively', async () => {
    window.localStorage.clear()
    mockGetProjects.mockResolvedValueOnce({
      projects: [{ id: 'proj_1', name: 'demo', local: true, localPath: '/tmp/demo', httpsUrl: 'https://github.com/org/demo.git' }],
    })
    await act(async () => {
      root.render(
        <>
          <WorkdeskBoard
            initialCards={[
              {
                id: 'merge-diverged-branches',
                groupKey: 'merge:diverged-branches',
                title: 'Diverged Branches',
                summary: 'Review diverged branches',
                scope: '1 project',
                projectCount: 1,
                iconName: 'LuGitMerge',
                categoryId: 'merge',
                categorySource: 'rule',
                state: 'prepared',
                itemIds: [],
                createdAt: 1,
                updatedAt: 1,
              },
              {
                id: 'sync-default-branches',
                groupKey: 'sync:default-branches',
                title: 'Sync Default Branches',
                summary: 'Sync upstream commits',
                scope: '1 project',
                projectCount: 1,
                iconName: 'LuRefreshCw',
                categoryId: 'branch',
                categorySource: 'rule',
                state: 'prepared',
                itemIds: [],
                createdAt: 1,
                updatedAt: 1,
              },
            ]}
          />
          <WorkdeskSettingsSection />
        </>
      )
    })

    const programTrigger = host.querySelector('[data-testid="workdesk-program-tasks-btn"]') as HTMLAnchorElement | null
    expect(programTrigger).not.toBeNull()
    expect(host.querySelector('[data-testid="workdesk-card-wrapper-merge-diverged-branches"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="workdesk-card-wrapper-sync-default-branches"]')).not.toBeNull()

    const mergeToggle = host.querySelector('[data-testid="workdesk-program-toggle-merge-diverged-branches"]') as HTMLInputElement | null
    expect(mergeToggle).not.toBeNull()
    expect(mergeToggle?.checked).toBe(true)

    // Disable merge-diverged-branches -> card hides immediately while sync-default-branches stays visible
    await act(async () => {
      mergeToggle?.click()
    })
    expect(host.querySelector('[data-testid="workdesk-card-wrapper-merge-diverged-branches"]')).toBeNull()
    expect(host.querySelector('[data-testid="workdesk-card-wrapper-sync-default-branches"]')).not.toBeNull()
    expect(window.localStorage.getItem('yggit.workdesk.disabled_program_tasks.v1')).toContain('merge-diverged-branches')

    // Enable All restores the card and clears stored disabled list
    const enableAllBtn = host.querySelector('[data-testid="workdesk-program-tasks-enable-all-btn"]') as HTMLButtonElement | null
    expect(enableAllBtn).not.toBeNull()
    await act(async () => {
      enableAllBtn?.click()
    })
    expect(host.querySelector('[data-testid="workdesk-card-wrapper-merge-diverged-branches"]')).not.toBeNull()
    expect(window.localStorage.getItem('yggit.workdesk.disabled_program_tasks.v1')).toBeNull()
  })

  it('locks Run Now button (loading + disabled) and shows live running phase banner when task has an activeRunId', async () => {
    mockAgentTasks = [
      {
        id: 'agent_task_locked',
        source: 'agent',
        origin: 'user',
        title: 'Locked Watch Rule',
        description: 'Detects bypasses',
        instruction: 'Scan unpushed diffs',
        category: 'review',
        enabled: true,
        activeRunId: 'watch_locked_run_99',
        activeSessionId: 'workdesk:agent_task_locked',
        activePhase: 'Evaluating 3 active repositories…',
        runningStartedAt: Date.now() - 2000,
        lastResults: [],
        createdAt: 100,
        updatedAt: 200,
      },
    ]

    await act(async () => {
      root.render(<WorkdeskTaskDetailView taskId="agent_task_locked" initialCard={projectAgentTaskToCard(mockAgentTasks[0])} enableWebMcp={false} />)
    })

    const leftBtn = host.querySelector('[data-testid="watch-left-run-btn"]') as HTMLButtonElement | null
    const rightBtn = host.querySelector('[data-testid="watch-detail-run-btn"]') as HTMLButtonElement | null
    expect(leftBtn?.disabled).toBe(true)
    expect(leftBtn?.getAttribute('data-loading')).toBe('true')
    expect(rightBtn?.disabled).toBe(true)
    expect(rightBtn?.getAttribute('data-loading')).toBe('true')
    expect(host.querySelector('[data-testid="watch-task-running-banner"]')).not.toBeNull()
    expect(host.textContent).toContain('Evaluating 3 active repositories…')
    expect(host.textContent).toContain('watch_locked_run_99')

    await act(async () => {
      rightBtn?.click()
    })
    expect(mockRunTask).not.toHaveBeenCalled()
  })

  it('exposes per-project exception & recovery switches inside Program Task detail config', async () => {
    resetIgnoredWorkdeskTargetsCache()
    clearIgnoredWorkdeskTargets()
    mockGetProjects.mockResolvedValueOnce({
      projects: [{ id: '/tmp/archived-repo', name: 'archived-repo', label: 'archived-repo', local: true, localPath: '/tmp/archived-repo', httpsUrl: '' }],
    })
    setWorkdeskProjectMark({
      taskId: 'sync-default-branches',
      repoId: '/tmp/archived-repo',
      repoAlias: 'archived-repo',
      state: 'invalid',
      markedBy: 'agent',
      reason: 'Remote 404 or archived',
    })

    await act(async () => {
      root.render(<WorkdeskProgramTaskDetailEditor taskId="sync-default-branches" />)
    })

    expect(host.textContent).toContain('archived-repo')
    expect(host.textContent).toContain('workdesk.programTasks.stateInvalidBadge')
    expect(host.textContent).toContain('workdesk.programTasks.markedByAgent')

    const toggle = host.querySelector('[data-testid="workdesk-project-mark-toggle-archived-repo"]') as HTMLInputElement | null
    expect(toggle).not.toBeNull()
    expect(toggle?.checked).toBe(false)

    await act(async () => {
      toggle?.click()
    })

    expect(isWorkdeskTargetIgnored('sync-default-branches', '/tmp/archived-repo', 'archived-repo')).toBe(false)
    await act(async () => {
      clearIgnoredWorkdeskTargets()
    })
  })
})
