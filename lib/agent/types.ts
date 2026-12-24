/**
 * Type definitions for ephemeral agent interaction, providers, and settings.
 */

import { LOCAL_BROWSER_MODELS } from './local-models'
import type { ClientServerPendingApproval, ClientServerPendingApprovalBranchCandidate, ClientServerPendingApprovalProjectCandidate } from './local-server-sync'
import type { AgentSidebarAnnotation, SpotlightTarget } from './spotlight-types'

export interface AgentApprovalCardCall {
  toolName: string
  parsedArgs: Record<string, unknown>
  branchCandidates?: ClientServerPendingApprovalBranchCandidate[]
  projectCandidates?: ClientServerPendingApprovalProjectCandidate[]
}

export interface AgentApprovalCardBatchProgress {
  phase: 'running' | 'paused' | 'done'
  completed: number
  total: number
  succeeded: number
  unresolved: number
  activeRepos?: string[]
  remainingCount?: number
  remainingRepoIds?: string[]
  pauseReason?: 'pilot' | 'rate_limited' | 'stopped'
  coolingOrigins?: Array<{ origin: string; remainingSec: number }>
}

export interface AgentQuotedMessageRef {
  id?: string
  /** Distinguishes quoting a specific executed card vs quoting an Agent/user text reply. */
  quoteKind?: 'card' | 'message'
  /** Specific card ID (`suggestionCard.id` or `approvalCard.approval.id`) when `quoteKind === 'card'`. */
  cardId?: string
  role: 'user' | 'assistant' | 'reference'
  runId?: string
  title?: string
  content: string
  actionLabel?: string
  sourceCreatedAt?: number
}

export interface AgentPersistedApprovalCard {
  approval: ClientServerPendingApproval
  calls: AgentApprovalCardCall[]
  repo?: string
  status: 'pending' | 'approved' | 'rejected' | 'error'
  selectedIds?: string[]
  resultSummary?: string
  projectResults?: ClientServerPendingApprovalProjectCandidate[]
  batchProgress?: AgentApprovalCardBatchProgress
  sourceQuote?: AgentQuotedMessageRef
  resolvedAt?: number
}

export type SuggestionActionKind = 'invoke_tool' | 'send_prompt' | 'open_page_capability' | 'refine_branch_filter' | 'select_branch_target'
export type SuggestionActionTone = 'primary' | 'danger' | 'neutral'

export interface AgentCapabilityProject {
  id: string
  name: string
  mode: 'edge' | 'local'
  checkout: string
  route?: string
  remoteUrl?: string
}

export interface AgentPageCapabilityAction {
  page: 'git'
  capability: 'yggit_audit_branches'
  args: Record<string, unknown>
  projects: AgentCapabilityProject[]
  requiresSelection: boolean
  allowModeSwitch?: boolean
}

export interface AgentBranchFilterPrompt {
  kind: 'local' | 'remote' | 'all'
  patterns?: string[]
  query?: string
  mergedInto?: string
  notMergedInto?: string
  containsBranch?: string
  onlyMerged?: boolean
  suggestedPrefixes?: Array<{ prefix: string; count: number }>
}

export interface AgentBranchTargetPicker {
  targetArgKey: string
  toolName: string
  baseArgs: Record<string, unknown>
  candidates: string[]
  allBranches?: string[]
  requestedTarget?: string
  selectedBranch?: string
}

export interface SuggestionActionItem {
  id: string
  label: string
  tone?: SuggestionActionTone
  kind: SuggestionActionKind
  toolName?: string
  toolArgs?: Record<string, unknown>
  prompt?: string
  pageCapability?: AgentPageCapabilityAction
}

export interface AgentProjectGroupingItem {
  projectId: string
  projectName: string
  currentGroup: string
  targetGroup: string
  originalTargetGroup: string
  originalIndex?: number
  reason?: string
  excluded?: boolean
}

export interface AgentProjectGroupingCardData {
  sourceGroupName?: string
  totalProjects: number
  existingGroups?: string[]
  items: AgentProjectGroupingItem[]
}

export interface AgentSuggestionNavigationLink {
  id: string
  label: string
  labelKey?: string
  labelParams?: Record<string, string | number>
  href: string
  icon?: 'workdesk' | 'repo' | 'branch' | 'logs' | 'settings'
  primary?: boolean
}

export interface AgentPersistedSuggestionCard {
  id: string
  title: string
  reason?: string
  branchCandidates?: ClientServerPendingApprovalBranchCandidate[]
  projectCandidates?: ClientServerPendingApprovalProjectCandidate[]
  branchFilterPrompt?: AgentBranchFilterPrompt
  branchTargetPicker?: AgentBranchTargetPicker
  projectGroupingPlan?: AgentProjectGroupingCardData
  navigationLinks?: AgentSuggestionNavigationLink[]
  externalTraceRunId?: string
  actions: SuggestionActionItem[]
  /** When set (or when multiple `send_prompt` choices are present), render as radio/checkbox options with a confirm button. */
  selectionMode?: 'single' | 'multiple'
  status: 'active' | 'dismissed' | 'triggered'
  triggeredActionId?: string
  customReply?: string
  sourceQuote?: AgentQuotedMessageRef
  createdAt: number
}

/** Maximum number of chat messages retained per persisted project thread. */
export const AGENT_CHAT_MAX_MESSAGES = 80

export type AgentProviderType =
  | 'chatgpt'
  | 'openai'
  | 'claude'
  | 'gemini'
  | 'deepseek'
  | 'ollama'
  | 'local-sdk'
  | 'claude-cli'
  | 'codex-cli'
  | 'antigravity-cli'
  | 'cursor-cli'
  | 'gemini-cli'
  | 'magpie'
  | 'byop'
  | 'vercel-free'
  | 'browser-ai'
  | 'browser-local'
  | 'kilo-free'

export type AgentCliAdapter = 'claude' | 'codex' | 'antigravity' | 'cursor' | 'gemini'

export interface EphemeralAgentConfig {
  provider: AgentProviderType
  model: string
  apiKey?: string
  hasApiKey?: boolean
  baseUrl?: string
  cliCommand?: string
  modelsEndpoint?: string
  contextWindow?: number
  temperature?: number
  maxTokens?: number
  stream?: boolean
  isSmallModel?: boolean
  systemPromptId?: string
  /** Transient runtime-resolved system prompt forwarded to workers/server runs; stripped from persisted model profiles. */
  systemPrompt?: string
}

export interface ModelPresetDefinition {
  name: string
  provider: AgentProviderType
  baseUrl: string
  modelsEndpoint?: string
  defaultModel: string
  models: Array<{ id: string; name: string }>
  requiresKey: boolean
  noZdrNotice: boolean
  description: string
  isLocal?: boolean
  isCli?: boolean
  cliAdapter?: AgentCliAdapter
}

export interface EndpointSuggestionPreset {
  id: string
  label: string
  baseUrl: string
  modelsEndpoint?: string
}

export const OPENAPI_ENDPOINT_SUGGESTIONS: EndpointSuggestionPreset[] = [
  {
    id: 'cpa',
    label: 'CPA (localhost:8317)',
    baseUrl: 'http://localhost:8317/v1',
  },
  {
    id: 'magpie',
    label: 'Magpie (127.0.0.1:3425)',
    baseUrl: 'http://127.0.0.1:3425/v1',
    modelsEndpoint: 'http://127.0.0.1:3425/v1/codex/models',
  },
  {
    id: 'ollama',
    label: 'Ollama (localhost:11434)',
    baseUrl: 'http://localhost:11434/v1',
  },
  {
    id: 'lm-studio',
    label: 'LM Studio (127.0.0.1:1234)',
    baseUrl: 'http://127.0.0.1:1234/v1',
  },
]

export const AGENT_PRESETS: Record<AgentProviderType, ModelPresetDefinition> = {
  chatgpt: {
    name: 'ChatGPT (OpenAPI)',
    provider: 'chatgpt',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'chatgpt-4o-latest',
    models: [
      { id: 'chatgpt-4o-latest', name: 'ChatGPT-4o-latest (ChatGPT 最新动态版本)' },
      { id: 'gpt-4o', name: 'GPT-4o (全能旗舰)' },
      { id: 'gpt-4o-mini', name: 'GPT-4o mini (轻量极速)' },
      { id: 'o3-mini', name: 'o3-mini (深度推理与代码优化)' },
      { id: 'o1', name: 'o1 (复杂多步推理)' },
      { id: 'o1-mini', name: 'o1-mini (快速推理)' },
      { id: 'gpt-4-turbo', name: 'GPT-4 Turbo' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: 'ChatGPT / OpenAI 官方标准 OpenAPI 接口。',
  },
  openai: {
    name: 'OpenAI (OpenAPI)',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: [
      { id: 'gpt-4o-mini', name: 'GPT-4o mini (轻量极速)' },
      { id: 'gpt-4o', name: 'GPT-4o (全能旗舰)' },
      { id: 'chatgpt-4o-latest', name: 'ChatGPT-4o-latest (最新动态对齐版本)' },
      { id: 'o3-mini', name: 'o3-mini (深度推理与代码优化)' },
      { id: 'o1', name: 'o1 (复杂多步推理)' },
      { id: 'o1-mini', name: 'o1-mini (快速推理)' },
      { id: 'gpt-4-turbo', name: 'GPT-4 Turbo' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: 'OpenAI 官方 OpenAPI 标准接口。',
  },
  claude: {
    name: 'Anthropic Claude (OpenAPI)',
    provider: 'claude',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-sonnet-20241022',
    models: [
      { id: 'claude-3-7-sonnet-latest', name: 'Claude 3.7 Sonnet (最新混合思考)' },
      { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet (代码前沿)' },
      { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku (轻量高并发)' },
      { id: 'claude-3-opus-20240229', name: 'Claude 3 Opus (长文本深度理解)' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: 'Anthropic 协议或兼容网关端点。',
  },
  gemini: {
    name: 'Google Gemini (OpenAPI)',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.0-flash',
    models: [
      { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash (高速多模态)' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro (超长上下文深度分析)' },
      { id: 'gemini-2.0-flash-lite', name: 'Gemini 2.0 Flash Lite (极轻低延迟)' },
      { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro' },
      { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: 'Google Gemini OpenAPI 兼容端点。',
  },
  deepseek: {
    name: 'DeepSeek (OpenAPI)',
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek-V3 (超强综合代码与日常对话)' },
      { id: 'deepseek-reasoner', name: 'DeepSeek-R1 (深度思维链推理)' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: 'DeepSeek 官方 OpenAI 兼容接口。',
  },
  ollama: {
    name: 'Ollama',
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5-coder',
    models: [
      { id: 'qwen2.5-coder', name: 'Qwen 2.5 Coder' },
      { id: 'deepseek-r1', name: 'DeepSeek R1' },
      { id: 'llama3.2', name: 'Llama 3.2' },
      { id: 'mistral', name: 'Mistral' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: false,
    description: '运行开源模型，数据不出内网。',
  },
  'local-sdk': {
    name: 'Local SDK (本地直连 / LM Studio / vLLM)',
    provider: 'local-sdk',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    models: [
      { id: 'local-model', name: 'Default Local Model' },
      { id: 'qwen2.5-coder-7b-instruct', name: 'Qwen 2.5 Coder 7B' },
      { id: 'deepseek-r1-distill-qwen-7b', name: 'DeepSeek R1 Distill Qwen 7B' },
      { id: 'llama-3.1-8b-instruct', name: 'Llama 3.1 8B Instruct' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    description: '本地端口（LM Studio、vLLM）零跳跃直连。',
  },
  'claude-cli': {
    name: 'Claude Code (Local CLI)',
    provider: 'claude-cli',
    baseUrl: 'claude',
    defaultModel: 'claude-sonnet-4-5',
    models: [
      { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' },
      { id: 'claude-opus-4-1', name: 'Claude Opus 4.1' },
      { id: 'claude-haiku-3-5', name: 'Claude Haiku 3.5' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    isCli: true,
    cliAdapter: 'claude',
    description: '调用本机官方 Claude Code CLI（claude），优先复用本地订阅登录态。',
  },
  'codex-cli': {
    name: 'OpenAI Codex (Local CLI / SDK)',
    provider: 'codex-cli',
    baseUrl: 'codex',
    defaultModel: 'gpt-5-codex',
    models: [
      { id: 'gpt-5-codex', name: 'GPT-5 Codex' },
      { id: 'gpt-5', name: 'GPT-5' },
      { id: 'o3', name: 'o3' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    isCli: true,
    cliAdapter: 'codex',
    description: '调用本机官方 OpenAI Codex CLI（codex exec），支持 ~/.codex/auth.json 登录态。',
  },
  'antigravity-cli': {
    name: 'Antigravity CLI (反重力 CLI / agy)',
    provider: 'antigravity-cli',
    baseUrl: 'agy',
    defaultModel: 'gemini-2.5-pro',
    models: [
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
      { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    isCli: true,
    cliAdapter: 'antigravity',
    description: '调用本机官方 Antigravity CLI（agy），支持动态拉取 agy models 清单。',
  },
  'cursor-cli': {
    name: 'Cursor Agent (Local CLI)',
    provider: 'cursor-cli',
    baseUrl: 'agent',
    defaultModel: 'auto',
    models: [
      { id: 'auto', name: 'Auto (Cursor Default)' },
      { id: 'claude-4-sonnet', name: 'Claude 4 Sonnet' },
      { id: 'gpt-5', name: 'GPT-5' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    isCli: true,
    cliAdapter: 'cursor',
    description: '调用本机 Cursor Agent CLI（agent / cursor-agent），复用 Cursor 登录态。',
  },
  'gemini-cli': {
    name: 'Gemini CLI (Local CLI)',
    provider: 'gemini-cli',
    baseUrl: 'gemini',
    defaultModel: 'gemini-2.5-pro',
    models: [
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
    ],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    isCli: true,
    cliAdapter: 'gemini',
    description: '调用本机官方 Gemini CLI（gemini），复用 Google 本地授权。',
  },
  magpie: {
    name: 'Magpie (企业/自建网关)',
    provider: 'magpie',
    baseUrl: 'http://127.0.0.1:3425/v1',
    modelsEndpoint: 'http://127.0.0.1:3425/v1/codex/models',
    defaultModel: 'workbuddy/deepseek-v4-pro',
    models: [
      { id: 'codex/gpt-6.1-sol', name: 'codex/gpt-6.1-sol' },
      { id: 'workbuddy/deepseek-v4-pro', name: 'workbuddy/deepseek-v4-pro' },
      { id: 'workbuddy/deepseek-v4.1-flash', name: 'workbuddy/deepseek-v4.1-flash' },
      { id: 'workbuddy/hy4flash-free', name: 'workbuddy/hy4flash-free' },
      { id: 'workbuddy-ai/hy4flash-free', name: 'workbuddy-ai/hy4flash-free' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: 'Magpie 企业网关，支持自定义模型列表接口与路由分组。',
  },
  byop: {
    name: 'Custom OpenAI-Compatible (自定义端点)',
    provider: 'byop',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: [
      { id: 'gpt-4o-mini', name: 'GPT-4o mini' },
      { id: 'gpt-4o', name: 'GPT-4o' },
      { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet' },
    ],
    requiresKey: true,
    noZdrNotice: false,
    description: '自建中转网关或第三方兼容服务端点。',
  },
  'vercel-free': {
    name: 'Vercel AI Gateway (Free)',
    provider: 'vercel-free',
    baseUrl: 'https://ai-gateway.vercel.sh/v1',
    defaultModel: 'reflection/beam-free',
    models: [{ id: 'reflection/beam-free', name: 'Reflection Beam 1.0 (Free, 1M Context)' }],
    requiresKey: false,
    noZdrNotice: true,
    description: '开箱即用免配置的免费测试服务。',
  },
  'browser-ai': {
    name: 'Browser AI',
    provider: 'browser-ai',
    baseUrl: 'browser://language-model',
    defaultModel: 'gemini-nano',
    models: [{ id: 'gemini-nano', name: 'Gemini Nano (Browser Built-in)' }],
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    description: 'Chrome 内置端侧大模型，跨站点共享模型缓存，无需 API Key 与外部网络。',
  },
  'browser-local': {
    name: 'Browser Local AI',
    provider: 'browser-local',
    baseUrl: 'browser://local-transformers',
    defaultModel: 'qwen3.5-0.8b-q4',
    models: LOCAL_BROWSER_MODELS.map((m) => ({
      id: m.id,
      name: m.name,
    })),
    requiresKey: false,
    noZdrNotice: false,
    isLocal: true,
    description: '基于 WebGPU / WASM 在浏览器本地下载并运行开源小模型，仅缓存在当前站点，无需 API Key。',
  },
  'kilo-free': {
    name: 'Kilo AI Gateway (Free)',
    provider: 'kilo-free',
    baseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    defaultModel: 'kilo-auto/free',
    models: [
      { id: 'kilo-auto/free', name: 'Kilo Auto Free (Nemotron / GLM / MiniMax)' },
      { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'NVIDIA Nemotron 3.5 Super VL (Free)' },
    ],
    requiresKey: false,
    noZdrNotice: true,
    description: 'Kilo AI Gateway 免费试用网关，通过本地代理转发，开箱即用无需配置 Key。',
  },
}

export const DEFAULT_AGENT_CONFIG: EphemeralAgentConfig = {
  provider: 'vercel-free',
  model: 'reflection/beam-free',
  baseUrl: 'https://ai-gateway.vercel.sh/v1',
  temperature: 0.2,
  stream: true,
}

export interface AgentToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface AgentChatMessage {
  id: string
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  name?: string
  tool_calls?: AgentToolCall[]
  tool_call_id?: string
  createdAt?: number
  durationMs?: number
  tokenUsage?: {
    promptTokens?: number
    completionTokens?: number
    totalTokens?: number
  }
  quotedMessage?: AgentQuotedMessageRef
  isStreaming?: boolean
  isError?: boolean
  isFallback?: boolean
  sessionId?: string
  runId?: string
  traceId?: string
  /** Internal scope partition metadata for token-budget compaction in unified cross-module sessions; stripped before LLM API requests. */
  scopeKey?: string
  scopeLabel?: string
  executionMode?: 'foreground' | 'background_detached'
  /** Marks non-conversational timeline entries such as background Workdesk automation receipts. */
  messageSource?: 'workdesk_auto'
  parentTaskRunId?: string
  statusTool?: { name: string; branch?: string }
  branchAuditFilters?: Record<string, unknown>
  branchAuditRepo?: string
  spotlightTargets?: SpotlightTarget[]
  sidebarSpotlightTargets?: AgentSidebarAnnotation[]
  spotlightRepo?: string
  approvalCard?: AgentPersistedApprovalCard
  suggestionCard?: AgentPersistedSuggestionCard
}

export interface AgentToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: {
      type: 'object'
      properties: Record<string, unknown>
      required?: string[]
    }
  }
}

export interface AgentCompletionResponse {
  id: string
  content: string
  toolCalls?: AgentToolCall[]
  usage?: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  }
  latencyMs?: number
}

export type AgentDockMode = 'collapsed' | 'quick-card' | 'dock-right' | 'dock-bottom' | 'modal'

export const AGENT_MAX_CONCURRENT_RUNS = 3
