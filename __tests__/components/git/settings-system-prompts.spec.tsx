/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { ModelChannelEditor } from '@/components/git/agent/settings/ModelChannelEditor'
import { SettingsSideNav } from '@/components/git/agent/settings/SettingsSideNav'
import { SystemPromptDetailEditor } from '@/components/git/agent/settings/SystemPromptDetailEditor'
import { SystemPromptsSettingsSection } from '@/components/git/agent/settings/SystemPromptsSettingsSection'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { Textarea } from '@/components/sk'
import { AgentContext, type AgentContextValue, DEFAULT_REDACTION_OPTIONS } from '@/lib/agent/agent-context'
import { DEFAULT_MODEL_FILTER } from '@/lib/agent/model-filter'
import { type AgentModelProfile, DEFAULT_MODEL_PROFILE } from '@/lib/agent/model-profiles'
import { defaultAgentPermissionStore } from '@/lib/agent/permissions'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import { AGENT_SYSTEM_PROMPT, PRESET_STANDARD_PROMPT_ID } from '@/lib/agent/system-prompt'
import { createCustomSystemPrompt, listSystemPrompts, SYSTEM_PROMPTS_STORAGE_KEY } from '@/lib/agent/system-prompts'
import { getLivePageTools } from '@/lib/mcp/live-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockSendAgentCompletion = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => '/local/settings/prompts',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/lib/agent/openapi-client', () => {
  const actual = jest.requireActual('@/lib/agent/openapi-client')
  return {
    ...actual,
    sendAgentCompletion: (...args: unknown[]) => mockSendAgentCompletion(...args),
  }
})

jest.mock('@monaco-editor/react', () => {
  return {
    __esModule: true,
    default: function MockMonacoEditor(props: {
      value?: string
      onChange?: (value: string) => void
      options?: {
        readOnly?: boolean
        wordWrap?: string
        glyphMargin?: boolean
        lineNumbersMinChars?: number
        renderLineHighlight?: string
        padding?: { top?: number; bottom?: number }
      }
    }) {
      const readOnly = Boolean(props.options?.readOnly)
      return (
        <textarea
          data-testid={readOnly ? 'monaco-prompt-readonly' : 'monaco-prompt-editor'}
          data-word-wrap={String(props.options?.wordWrap ?? '')}
          data-glyph-margin={String(props.options?.glyphMargin ?? '')}
          data-line-numbers-min-chars={String(props.options?.lineNumbersMinChars ?? '')}
          data-line-highlight={String(props.options?.renderLineHighlight ?? '')}
          data-padding-top={String(props.options?.padding?.top ?? '')}
          readOnly={readOnly}
          value={props.value || ''}
          onChange={(e) => props.onChange?.(e.target.value)}
        />
      )
    },
    DiffEditor: function MockMonacoDiffEditor(props: { original?: string; modified?: string; options?: { readOnly?: boolean; renderSideBySide?: boolean } }) {
      return (
        <div
          data-testid="monaco-prompt-diff-editor"
          data-original={props.original || ''}
          data-modified={props.modified || ''}
          data-inline-diff={String(props.options?.renderSideBySide === false)}
          data-readonly={String(Boolean(props.options?.readOnly))}
        />
      )
    },
  }
})

function buildAgentCtx(profile: AgentModelProfile, saveProfile = jest.fn()): AgentContextValue {
  const defaultStore = defaultAgentPermissionStore()
  return {
    config: profile.config,
    profiles: [profile],
    activeProfileId: profile.id,
    saveProfile,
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
    dockMode: 'collapsed',
    setDockMode: jest.fn(),
    messages: [],
    isProcessing: false,
    sendMessage: jest.fn(),
    retryMessage: jest.fn(),
    clearMessages: jest.fn(),
    activeResultSummary: null,
    activeRepo: '',
    setActiveRepo: jest.fn(),
    modelFilter: DEFAULT_MODEL_FILTER,
    setModelFilter: jest.fn(),
  }
}

describe('SystemPromptsSettingsSection, SystemPromptDetailEditor & ModelChannelEditor', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.localStorage.clear()
    mockPush.mockReset()
    mockReplace.mockReset()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    window.localStorage.removeItem(SYSTEM_PROMPTS_STORAGE_KEY)
  })

  it('renders custom card above preset card as list-only items without exposing body content in list cards', async () => {
    createCustomSystemPrompt({
      name: '安全审计专用',
      description: '审计专用说明',
      content: 'UNIQUE_CUSTOM_SECRET_INSTRUCTION_TEXT',
      targetTier: 'standard',
    })

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <SettingsSideNav activeSection="prompts" />
              <SystemPromptsSettingsSection />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const text = document.body.textContent || ''
    const sideNavLinks = Array.from(host.querySelectorAll('aside nav a'))
    expect(sideNavLinks[0]?.getAttribute('href')).toBe('/local/settings/general')
    expect(sideNavLinks[0]?.getAttribute('aria-label')).toBe('通用设置')
    const promptsLink = host.querySelector('a[href="/local/settings/prompts"]')
    expect(promptsLink).not.toBeNull()
    expect(promptsLink?.getAttribute('aria-label')).toBe('系统提示词')
    expect(text.indexOf('自定义系统提示词')).toBeLessThan(text.indexOf('内置预设'))
    expect(text).toContain('安全审计专用')
    expect(text).toContain('标准完整')
    expect(text).toContain('轻量精简')
    // Custom row has delete button + icon-only detail button; preset rows have icon-only detail button
    const customList = host.querySelector('[data-testid="custom-prompts-list"]')
    const customListButtons = Array.from(customList?.querySelectorAll('button') || []).map((b) => b.textContent?.trim() || b.getAttribute('aria-label'))
    expect(customListButtons).toEqual(['删除', '查看详情'])
    expect(text).not.toContain('只读')
    expect(text).not.toContain('复制为自定义')
    // Stats should format >= 1000 with K inside Badge next to title
    expect(text).toMatch(/\d+(?:\.\d)?K 字符/)
    // List view must not render prompt full content inline
    expect(text).not.toContain('UNIQUE_CUSTOM_SECRET_INSTRUCTION_TEXT')
    expect(text).not.toContain('Core Intent & Execution Discipline')
    // Preset list has icon-only detail button per row and clickable title link
    const presetList = host.querySelector('[data-testid="preset-prompts-list"]')
    const presetDetailButtons = Array.from(presetList?.querySelectorAll('button') || [])
    expect(presetDetailButtons).toHaveLength(2)
    expect(presetDetailButtons.every((b) => (b.textContent?.trim() || '') === '' && b.getAttribute('aria-label') === '查看详情')).toBe(true)
    expect(presetList?.querySelector('a[href="/local/settings/prompts/preset%3Astandard"]')).not.toBeNull()

    await act(async () => {
      presetDetailButtons[0]?.click()
    })
    expect(mockPush).toHaveBeenCalledWith('/local/settings/prompts/preset%3Astandard')

    const addBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('新建提示词'))
    expect(addBtn).toBeDefined()
    await act(async () => {
      addBtn!.click()
    })
    expect(mockPush).toHaveBeenCalledWith('/local/settings/prompts/new')
  })

  it('shows read-only preset details, shared Form/Textarea controls, WebMCP drafting, inline AI diff workflow, and editor views', async () => {
    const webMcpTools = new Map<string, WebMcpToolDefinition>()
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      value: {
        registerTool: (tool: WebMcpToolDefinition, { signal }: { signal: AbortSignal }) => {
          webMcpTools.set(tool.name, tool)
          signal.addEventListener('abort', () => webMcpTools.delete(tool.name), { once: true })
          return Promise.resolve()
        },
      },
    })

    const sendMessage = jest.fn()
    const setDockMode = jest.fn()
    const agentCtx: AgentContextValue = {
      ...buildAgentCtx(DEFAULT_MODEL_PROFILE),
      sendMessage,
      setDockMode,
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={agentCtx}>
                <Textarea data-testid="shared-textarea-check" placeholder="shared" />
                <SystemPromptDetailEditor promptId={PRESET_STANDARD_PROMPT_ID} />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const sharedTextarea = host.querySelector('[data-testid="shared-textarea-check"]') as HTMLTextAreaElement
    expect(sharedTextarea).not.toBeNull()
    expect(sharedTextarea.className).toContain('resize-none')
    expect(sharedTextarea.className).toContain('bg-panel')
    expect(sharedTextarea.className).toContain('dark:bg-paper')

    const readonlyContainer = host.querySelector('[data-testid="preset-prompt-readonly-content"]')
    expect(readonlyContainer).not.toBeNull()
    expect(readonlyContainer!.querySelector('[data-slot="code-editor"]')?.className).toContain('h-[clamp(340px,48vh,540px)]')
    expect(readonlyContainer!.querySelector('[data-testid="code-editor-markdown-preview"]')).not.toBeNull()
    expect(readonlyContainer!.querySelector('[data-editor-view="source"]')).toBeNull()
    expect(readonlyContainer!.querySelector('[data-editor-view="preview"]')).toBeNull()
    expect(document.getElementById('prompt-editor-name')).toBeNull()
    expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent?.includes('保存'))).toBe(false)

    // Pin Code button switches read-only preset into Monaco source view with word-wrap toggle
    const presetCodePinBtn = readonlyContainer!.querySelector('[data-testid="markdown-code-pin-btn"]') as HTMLButtonElement | null
    expect(presetCodePinBtn).not.toBeNull()
    await act(async () => {
      presetCodePinBtn!.click()
    })
    const readonlyEditor = host.querySelector('[data-testid="monaco-prompt-readonly"]') as HTMLTextAreaElement
    expect(readonlyEditor).not.toBeNull()
    expect(readonlyEditor.readOnly).toBe(true)
    expect(readonlyEditor.value).toContain('You are Git Agent, an expert Git diagnostic')
    expect(readonlyEditor.value).toBe(AGENT_SYSTEM_PROMPT.content)
    expect(Array.from(readonlyContainer!.querySelectorAll<HTMLButtonElement>('[data-slot="code-editor-toolbar"] button')).some((b) => b.textContent?.includes('换行'))).toBe(true)

    // Preset WebMCP update must be rejected as readonly
    const presetUpdateResult = (await webMcpTools.get('yggit_update_prompt_draft')?.execute({ content: 'overwrite' })) as {
      ok: boolean
      error?: { code: string }
    }
    expect(presetUpdateResult?.ok).toBe(false)
    expect(presetUpdateResult?.error?.code).toBe('readonly_preset')

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={agentCtx}>
                <SystemPromptDetailEditor promptId="new" />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const nameInput = document.getElementById('prompt-editor-name') as HTMLInputElement
    const editorShell = document.getElementById('prompt-editor-content')
    const contentEditor = host.querySelector('[data-testid="monaco-prompt-editor"]') as HTMLTextAreaElement
    const verticalForm = host.querySelector('#system-prompt-detail-form [data-slot="form"]')
    const verticalFields = host.querySelectorAll('#system-prompt-detail-form [data-slot="form-field"][data-layout="vertical"]')
    expect(verticalForm?.className).toContain('gap-5')
    expect(verticalFields.length).toBe(3)
    expect(nameInput).not.toBeNull()
    expect(nameInput.className).toContain('h-8')
    expect(nameInput.className).not.toContain('flex-1')
    expect(nameInput.className).toContain('bg-panel')
    expect(nameInput.className).toContain('dark:bg-paper')
    expect(editorShell).not.toBeNull()
    expect(editorShell!.className).toContain('bg-panel')
    expect(editorShell!.className).toContain('border-line')
    expect(editorShell!.querySelector('[data-slot="code-editor-toolbar"]')).not.toBeNull()
    expect(editorShell!.querySelector('[data-slot="code-editor-statusbar"]')).not.toBeNull()
    expect(contentEditor).not.toBeNull()
    expect(contentEditor.getAttribute('data-glyph-margin')).toBe('false')
    expect(contentEditor.getAttribute('data-line-numbers-min-chars')).toBe('0')
    expect(contentEditor.getAttribute('data-line-highlight')).toBe('none')
    expect(contentEditor.getAttribute('data-padding-top')).toBe('12')

    // Live WebMCP tools + projectTurnTools expose prompt draft controls
    expect(getLivePageTools().map((tool) => tool.name)).toEqual(expect.arrayContaining(['yggit_list_system_prompts', 'yggit_get_prompt_editor_state', 'yggit_update_prompt_draft']))
    const turnTools = projectTurnTools('local', '', false)
    expect(turnTools.definitions.some((d) => d.function.name === 'yggit_update_prompt_draft')).toBe(true)

    await act(async () => {
      await webMcpTools.get('yggit_update_prompt_draft')?.execute({
        name: '安全审计详情新建',
        description: 'Strict diff audit',
        content: 'Detail page created prompt instructions.',
      })
    })
    expect(nameInput.value).toBe('安全审计详情新建')
    expect(contentEditor.value).toBe('Detail page created prompt instructions.')

    // Verify Word Wrap ("换行" / "不换行") and Markdown ("源码" / "预览") views in CodeEditor toolbar
    expect(contentEditor.getAttribute('data-word-wrap')).toBe('on')
    const wrapBtn = Array.from(editorShell!.querySelectorAll<HTMLButtonElement>('[data-slot="code-editor-toolbar"] button')).find((b) => b.textContent?.includes('换行'))
    expect(wrapBtn).toBeDefined()
    expect(wrapBtn!.getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      wrapBtn!.click()
    })
    expect(contentEditor.getAttribute('data-word-wrap')).toBe('off')
    expect(wrapBtn!.textContent).toContain('不换行')

    expect(editorShell!.querySelector('[data-editor-view="preview"]')).toBeNull()
    expect(editorShell!.querySelector('[data-editor-view="source"]')).toBeNull()
    const pinCodeBtn = editorShell!.querySelector<HTMLButtonElement>('[data-testid="markdown-code-pin-btn"]')
    expect(pinCodeBtn).not.toBeNull()
    await act(async () => {
      pinCodeBtn!.click()
    })
    expect(pinCodeBtn!.getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      pinCodeBtn!.click()
    })
    const markdownPreview = editorShell!.querySelector('[data-testid="code-editor-markdown-preview"]')
    expect(markdownPreview).not.toBeNull()
    expect(markdownPreview!.textContent).toContain('Detail page created prompt instructions.')
    const previewTrigger = editorShell!.querySelector<HTMLElement>('[data-testid="code-editor-preview-trigger"]')
    expect(previewTrigger).not.toBeNull()
    await act(async () => {
      previewTrigger!.click()
    })
    expect(editorShell!.querySelector('[data-testid="code-editor-markdown-preview"]')).toBeNull()

    // Verify 4-state inline AI workflow inside unified CodeEditor (idle -> assist -> generating -> review diff -> accept)
    mockSendAgentCompletion.mockReset()
    mockSendAgentCompletion.mockImplementationOnce(async ({ onDelta }: { onDelta?: (delta: string) => void }) => {
      onDelta?.('Refined ')
      onDelta?.('strict audit system prompt.')
      return { content: 'Refined strict audit system prompt.' }
    })

    const aiToggleBtn = editorShell!.querySelector('[data-slot="code-editor-statusbar"] button') as HTMLButtonElement | null
    expect(aiToggleBtn).not.toBeNull()
    expect(aiToggleBtn!.textContent).toContain('AI 辅助')
    await act(async () => {
      aiToggleBtn!.click()
    })

    const drawer = editorShell!.querySelector('[data-slot="code-editor-inline-drawer"]')
    expect(drawer).not.toBeNull()
    const optimizeBtn = Array.from(drawer!.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === '优化')
    expect(optimizeBtn).toBeDefined()
    await act(async () => {
      optimizeBtn!.click()
    })

    const diffEditor = editorShell!.querySelector('[data-testid="monaco-prompt-diff-editor"]')
    expect(diffEditor).not.toBeNull()
    expect(diffEditor!.getAttribute('data-original')).toBe('Detail page created prompt instructions.')
    expect(diffEditor!.getAttribute('data-modified')).toBe('Refined strict audit system prompt.')
    expect(diffEditor!.getAttribute('data-inline-diff')).toBe('true')
    expect(setDockMode).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()

    const acceptBtn = Array.from(editorShell!.querySelectorAll<HTMLButtonElement>('[data-slot="code-editor-statusbar"] button')).find((b) => b.textContent?.includes('接受修改'))
    expect(acceptBtn).toBeDefined()
    await act(async () => {
      acceptBtn!.click()
    })

    expect(editorShell!.querySelector('[data-testid="monaco-prompt-diff-editor"]')).toBeNull()
    expect(editorShell!.querySelector('[data-slot="code-editor-inline-drawer"]')).toBeNull()
    const updatedEditor = host.querySelector('[data-testid="monaco-prompt-editor"]') as HTMLTextAreaElement
    expect(updatedEditor.value).toBe('Refined strict audit system prompt.')

    const form = document.getElementById('system-prompt-detail-form') as HTMLFormElement
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    const created = listSystemPrompts().find((p) => p.name === '安全审计详情新建' && p.kind === 'custom')
    expect(created).toBeDefined()
    expect(created?.description).toBe('Strict diff audit')
    expect(created?.content).toBe('Refined strict audit system prompt.')
  })

  it('binds isSmallModel and custom systemPromptId when saving a model profile', async () => {
    const custom = createCustomSystemPrompt({
      name: 'Fast Concise Small',
      content: 'Return concise bullet lists.',
      targetTier: 'compact',
    })
    const profile: AgentModelProfile = {
      ...DEFAULT_MODEL_PROFILE,
      id: 'local-small-model',
      name: 'Local Qwen 7B',
      config: {
        provider: 'byop',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        hasApiKey: true,
      },
    }
    const saveProfile = jest.fn()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <ConfirmProvider>
              <AgentContext.Provider value={buildAgentCtx(profile, saveProfile)}>
                <ModelChannelEditor profile={profile} />
              </AgentContext.Provider>
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const smallToggle = document.getElementById('agent-model-small-toggle') as HTMLButtonElement
    const promptSelect = document.getElementById('agent-model-system-prompt') as HTMLButtonElement
    expect(smallToggle).not.toBeNull()
    expect(promptSelect).not.toBeNull()
    expect(smallToggle.getAttribute('aria-checked')).toBe('false')
    expect(promptSelect.textContent).toContain('标准完整 (预设)')
    expect(promptSelect.className).toContain('w-full')
    expect(promptSelect.className).toContain('bg-panel')
    expect(promptSelect.className).toContain('dark:bg-paper')
    expect(promptSelect.closest('[data-slot="form-field"][data-layout="horizontal"]')).not.toBeNull()
    expect(promptSelect.closest('[class*="md:ml-auto"]')).not.toBeNull()

    // Clicking the left label text must NOT trigger or toggle either control on the right
    const leftPromptLabel = document.getElementById('agent-model-system-prompt-label')
    const leftSmallLabel = document.getElementById('agent-model-small-label')
    expect(leftPromptLabel?.tagName).toBe('SPAN')
    expect(leftSmallLabel?.tagName).toBe('SPAN')

    await act(async () => {
      leftSmallLabel?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      leftPromptLabel?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(smallToggle.getAttribute('aria-checked')).toBe('false')
    expect(promptSelect.getAttribute('aria-expanded')).toBe('false')

    await act(async () => {
      smallToggle.click()
    })
    expect(smallToggle.getAttribute('aria-checked')).toBe('true')
    expect(promptSelect.textContent).toContain('轻量精简 (预设)')

    await act(async () => {
      promptSelect.click()
    })

    // Dropdown should be a flat list without "智能默认" option or "预设" group header, while labeling presets in parentheses
    const listboxText = document.querySelector('[role="listbox"]')?.textContent || ''
    expect(listboxText).toContain('标准完整 (预设)')
    expect(listboxText).toContain('轻量精简 (预设)')
    expect(listboxText).not.toContain('智能默认')
    expect(document.querySelectorAll('[role="presentation"]').length).toBe(0)

    const customOption = Array.from(document.querySelectorAll('[role="option"], button')).find((el) => el.textContent?.includes('Fast Concise Small')) as HTMLElement | undefined
    expect(customOption).toBeDefined()

    await act(async () => {
      customOption!.click()
    })

    const saveBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('button[type="submit"]')).find((b) => b.textContent?.includes('保存'))
    expect(saveBtn).toBeDefined()

    await act(async () => {
      saveBtn!.click()
    })

    expect(saveProfile).toHaveBeenCalledTimes(1)
    const savedArg = saveProfile.mock.calls[0]?.[0] as AgentModelProfile
    expect(savedArg.config.isSmallModel).toBe(true)
    expect(savedArg.config.systemPromptId).toBe(custom.id)
  })
})
