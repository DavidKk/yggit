'use client'

import { removeBrowserDownload, requestOpenDownloadCenter, upsertBrowserDownload } from '@/lib/downloads/browser-downloads'

import { getBrowserAiDebugOverride, setBrowserAiDebugOverride } from './browser-ai-debug'
import { markLocalRuntimeWarmedUp } from './local-warmup'
import { formatReferencedUserMessage } from './message-reference'
import { recordKnownContextWindow } from './model-context-window'
import { RedactionEngine } from './redact/engine'
import { StreamingUnmasker, unmaskText } from './redact/unmask'
import type { AgentChatMessage, AgentCompletionResponse } from './types'

export type BrowserAiStatus = 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'preparing' | 'available'

interface DownloadProgressEvent extends Event {
  loaded?: number
}

interface LanguageModelMonitor {
  addEventListener: (type: 'downloadprogress', listener: (event: DownloadProgressEvent) => void) => void
}

interface LanguageModelCreateOptions {
  signal?: AbortSignal
  initialPrompts?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  systemPrompt?: string
  temperature?: number
  monitor?: (monitor: LanguageModelMonitor) => void
}

interface LanguageModelSession {
  prompt: (input: string, options?: { signal?: AbortSignal }) => Promise<string>
  promptStreaming?: (input: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>
  destroy?: () => void
}

interface LanguageModelApi {
  availability?: (options?: Record<string, unknown>) => Promise<string>
  capabilities?: () => Promise<{ available?: string }>
  create: (options?: LanguageModelCreateOptions) => Promise<LanguageModelSession>
}

const BROWSER_AI_DOWNLOAD_ID = 'browser-ai:gemini-nano'

const COMPACT_BROWSER_AI_SYSTEM_PROMPT = `You are Yggi, a Git assistant in Yggdrasil.
When a tool call is needed from the Available tools list provided below, output ONLY a fenced \`\`\`tool_code block using JSON {"name": "...", "arguments": {...}}, e.g.:
\`\`\`tool_code
{"name": "<tool_name>", "arguments": {"targetBranch": "master"}}
\`\`\`
ONLY call tools that appear in the Available tools list provided in this request. Once a [tool ...] result in the conversation already contains the facts needed for the latest User question, STOP calling tools and answer the latest User question directly in plain text (do NOT output another tool_code block; treat [Referenced message] only as context for which commit/branch is being asked about, not as an extra task to execute). Note: a commit's "previous commit" (上一个提交 / 父提交) is found in \`previousCommits\` / \`parentCommits\`, NOT the commit's own \`hash\`. NEVER invent tool names, and NEVER invoke destructive cleanup/delete/merge/sync tools unless the user explicitly requested that destructive operation and that tool is provided in Available tools. Reply concisely in Simplified Chinese when the user writes in Chinese.`

/** Compact JSON tool payloads cleanly without amputating `total` / `count` / local branch summary fields. */
function clipToolOutputForBrowserAi(raw: string, maxChars: number): string {
  if (raw.length <= maxChars) return raw
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if ('sidebarSpotlightTargets' in parsed) {
        delete parsed.sidebarSpotlightTargets
        const withoutSpotlight = JSON.stringify(parsed)
        if (withoutSpotlight.length <= maxChars) return withoutSpotlight
      }
      if ('groupedSummary' in parsed && parsed.plan && typeof parsed.plan === 'object') {
        const rawPlan = parsed.plan as Record<string, unknown>
        const compactPlanPayload = {
          message: parsed.message,
          totalProjects: parsed.totalProjects ?? rawPlan.totalProjects,
          sourceGroupName: rawPlan.sourceGroupName,
          newGroupsToCreate: parsed.newGroupsToCreate ?? rawPlan.newGroupsToCreate,
          actionsCount: Array.isArray(rawPlan.actions) ? rawPlan.actions.length : 0,
          groupStats: parsed.groupStats,
        }
        const compactWithSummary = { ...compactPlanPayload, groupedSummary: parsed.groupedSummary }
        const withSummaryStr = JSON.stringify(compactWithSummary)
        if (withSummaryStr.length <= maxChars) return withSummaryStr
        const statsOnlyStr = JSON.stringify(compactPlanPayload)
        if (statsOnlyStr.length <= maxChars) return statsOnlyStr
      }
      for (const arrayKey of ['items', 'commits', 'branches', 'mergedBranches', 'unmergedBranches', 'projects', 'files'] as const) {
        const rawList = parsed[arrayKey]
        if (!Array.isArray(rawList)) continue
        // Strip verbose nested commit metadata inside merged/unmerged branch arrays before budgeting rows
        const list =
          arrayKey === 'mergedBranches' || arrayKey === 'unmergedBranches'
            ? rawList.map((entry) => {
                if (!entry || typeof entry !== 'object') return entry
                const rec = entry as Record<string, unknown>
                const latest = rec.latestCommit && typeof rec.latestCommit === 'object' ? (rec.latestCommit as Record<string, unknown>) : null
                return {
                  name: rec.name,
                  isRemote: rec.isRemote,
                  ...(typeof rec.unmergedCommitsCount === 'number' ? { ahead: rec.unmergedCommitsCount } : {}),
                  ...(typeof latest?.shortHash === 'string' && latest.shortHash ? { commit: latest.shortHash } : {}),
                }
              })
            : rawList
        const compactBase: Record<string, unknown> = { ...parsed }
        delete compactBase[arrayKey]
        const total =
          typeof parsed.total === 'number'
            ? parsed.total
            : typeof parsed.totalMergedCount === 'number'
              ? parsed.totalMergedCount
              : typeof parsed.totalUnmergedCount === 'number'
                ? parsed.totalUnmergedCount
                : typeof parsed.count === 'number'
                  ? parsed.count
                  : list.length
        const kept: unknown[] = []
        for (const entry of list) {
          const candidate = JSON.stringify({ ...compactBase, total, truncatedItems: true, [arrayKey]: [...kept, entry] })
          if (candidate.length > maxChars) break
          kept.push(entry)
        }
        return JSON.stringify({
          ...compactBase,
          total,
          shown: kept.length,
          truncatedItems: kept.length < list.length,
          [arrayKey]: kept,
        })
      }
    } catch {
      // Fall back to plain prefix clip below for non-JSON or partial tool text
    }
  }
  return `${raw.slice(0, maxChars)}...`
}

function buildCompactBrowserAiInput(
  messages: Array<Pick<AgentChatMessage, 'role' | 'content' | 'name' | 'tool_calls' | 'quotedMessage'>>,
  maxMessages = 8,
  maxTotalChars = 6000
): { systemPrompt: string; promptText: string } {
  const synthOnly = messages.some((m) => m.role === 'system' && m.content?.includes('Do NOT output any tool_code'))
  const plannerOnly = messages.some((m) => m.role === 'system' && m.content?.includes('Yggi Intent & Task Planner'))
  const availableToolsLines = messages.filter((m) => m.role === 'system' && m.content?.trim().startsWith('Available tools:')).map((m) => m.content.trim())
  const hasAvailableTools = availableToolsLines.length > 0
  const hasBranchAuditTool = availableToolsLines.some((line) => line.includes('yggit_audit_branches('))
  const synthSystemLines = synthOnly ? messages.filter((m) => m.role === 'system' && m.content?.includes('Do NOT output any tool_code')).map((m) => m.content.trim()) : []
  const otherSystem = synthOnly
    ? synthSystemLines.join('\n').slice(0, 1200)
    : messages
        .filter(
          (m) =>
            m.role === 'system' &&
            m.content &&
            !m.content.trim().startsWith('Available tools:') &&
            !m.content.includes('You are Git Agent, an expert Git diagnostic') &&
            !m.content.includes('You are Yggi, an embedded Git assistant')
        )
        .map((m) => {
          let text = m.content.trim()
          if (!hasBranchAuditTool && text.includes('- Branch Scope Follow-ups:')) {
            text = text.replace(/\n?- Branch Scope Follow-ups:[^\n]*/g, '')
          }
          return text
        })
        .filter(Boolean)
        .join('\n')
        .slice(0, 2200)
  const extraSystem = [...availableToolsLines, ...(otherSystem ? [otherSystem] : [])].join('\n\n')

  const today = new Date().toISOString().slice(0, 10)
  const basePrompt = plannerOnly
    ? 'You are Yggi Intent & Task Planner. Output strictly valid JSON only.'
    : synthOnly || !hasAvailableTools
      ? 'You are Yggi, a Git assistant in Yggdrasil. Do NOT output any tool_code or JSON tool block. Answer directly in plain concise text (reply in Simplified Chinese if the user writes in Chinese).'
      : COMPACT_BROWSER_AI_SYSTEM_PROMPT
  const systemPrompt = plannerOnly ? extraSystem || basePrompt : extraSystem ? `${basePrompt}\nToday: ${today}\n\n${extraSystem}` : `${basePrompt}\nToday: ${today}`

  const nonSystem = messages.filter((m) => m.role !== 'system').slice(-maxMessages)
  const formatted: string[] = []
  let total = 0
  const maxPerMessage = Math.max(1200, Math.floor(maxTotalChars * 0.6))

  // Keep most recent messages first within character budget
  for (let i = nonSystem.length - 1; i >= 0; i--) {
    const m = nonSystem[i]
    const label = m.role === 'user' ? 'User' : m.role === 'assistant' ? 'Assistant' : `[tool ${m.name || 'tool'}]`
    let raw = (m.content || '').trim()
    if (m.role === 'user') raw = formatReferencedUserMessage(raw, m.quotedMessage, 400)
    if (!raw && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      raw = `[calling ${m.tool_calls.map((tc) => tc.function.name).join(', ')}]`
    }
    if (!raw) continue
    const clipped = m.role === 'tool' ? clipToolOutputForBrowserAi(raw, maxPerMessage) : raw.length > maxPerMessage ? `${raw.slice(0, maxPerMessage)}...` : raw
    const line = `${label}: ${clipped}`
    if (formatted.length > 0 && total + line.length > maxTotalChars) break
    formatted.unshift(line)
    total += line.length
  }

  return { systemPrompt, promptText: formatted.join('\n\n') }
}

function isInputTooLargeError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '')
  return /too large|quota|context length|token limit/i.test(msg)
}

let activeSessionPromise: Promise<LanguageModelSession> | null = null
let activePhase: 'downloading' | 'preparing' | null = null
let activePercent: number | undefined

function getLanguageModelApi(): LanguageModelApi | null {
  if (typeof globalThis === 'undefined') return null
  const win = globalThis as unknown as {
    LanguageModel?: LanguageModelApi
    ai?: { languageModel?: LanguageModelApi }
  }
  if (win.LanguageModel && typeof win.LanguageModel.create === 'function') {
    return win.LanguageModel
  }
  if (win.ai?.languageModel && typeof win.ai.languageModel.create === 'function') {
    return win.ai.languageModel
  }
  return null
}

function mapRawAvailability(raw: string | undefined): BrowserAiStatus {
  switch (raw) {
    case 'available':
    case 'readily':
      return 'available'
    case 'downloadable':
    case 'after-download':
      return 'downloadable'
    case 'downloading':
      return 'downloading'
    case 'unavailable':
    case 'no':
    default:
      return 'unavailable'
  }
}

export async function getBrowserAiAvailability(): Promise<{ status: BrowserAiStatus; percent?: number }> {
  const override = getBrowserAiDebugOverride()
  if (override !== 'real' && activePhase === null) {
    return { status: override }
  }

  const api = getLanguageModelApi()
  if (!api) return { status: 'unsupported' }

  if (activePhase === 'preparing') return { status: 'preparing', percent: 100 }
  if (activePhase === 'downloading') return { status: 'downloading', percent: activePercent }

  try {
    if (typeof api.availability === 'function') {
      const raw = await api.availability()
      return { status: mapRawAvailability(raw) }
    }
    if (typeof api.capabilities === 'function') {
      const caps = await api.capabilities()
      return { status: mapRawAvailability(caps?.available) }
    }
    return { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

export interface EnsureBrowserAiOptions {
  systemPrompt?: string
  temperature?: number
  signal?: AbortSignal
  openProgressPopover?: boolean
  onStatusChange?: (status: BrowserAiStatus, percent?: number) => void
}

/**
 * Ensures a Chrome Built-in AI (Gemini Nano) session is ready.
 * If already installed globally in Chrome, skips download UI completely.
 * If downloadable, triggers download on user gesture and reports progress to the top-right DownloadCenter.
 */
export async function ensureBrowserAiSession(options: EnsureBrowserAiOptions = {}): Promise<LanguageModelSession> {
  const override = getBrowserAiDebugOverride()
  if (override === 'unsupported') {
    throw new Error('Browser AI (Chrome Prompt API) is not supported in this browser.')
  }
  if (override === 'unavailable') {
    throw new Error('Browser AI model is unavailable on this device or Chrome Prompt API is disabled.')
  }
  if (override === 'downloadable') {
    if (activeSessionPromise) return activeSessionPromise
    const startedAt = Date.now()
    const runSimulated = async (): Promise<LanguageModelSession> => {
      try {
        for (const pct of [0, 25, 60, 90, 100]) {
          if (pct >= 100) {
            activePhase = 'preparing'
            activePercent = 100
            options.onStatusChange?.('preparing', 100)
            upsertBrowserDownload({
              id: BROWSER_AI_DOWNLOAD_ID,
              kind: 'browser-ai',
              title: 'Gemini Nano',
              subtitle: 'Browser AI · Local (Debug)',
              status: 'running',
              phase: 'prepare',
              percent: undefined,
              detail: '100%',
              startedAt,
            })
            if (options.openProgressPopover) requestOpenDownloadCenter()
          } else {
            activePhase = 'downloading'
            activePercent = pct
            options.onStatusChange?.('downloading', pct)
            upsertBrowserDownload({
              id: BROWSER_AI_DOWNLOAD_ID,
              kind: 'browser-ai',
              title: 'Gemini Nano',
              subtitle: 'Browser AI · Local (Debug)',
              status: 'running',
              phase: 'download',
              percent: pct,
              detail: `${pct}%`,
              startedAt,
            })
            if (pct === 0 && options.openProgressPopover) requestOpenDownloadCenter()
          }
          await new Promise((r) => setTimeout(r, 450))
        }
        removeBrowserDownload(BROWSER_AI_DOWNLOAD_ID)
        setBrowserAiDebugOverride('real')
        markLocalRuntimeWarmedUp('browser-ai')
        options.onStatusChange?.('available', 100)
        return {
          prompt: async (input: string) => `[Debug Browser AI] ${input}`,
          destroy: () => {},
        }
      } finally {
        activePhase = null
        activePercent = undefined
        activeSessionPromise = null
      }
    }
    activeSessionPromise = runSimulated()
    return activeSessionPromise
  }

  const api = getLanguageModelApi()
  if (!api) {
    throw new Error('Browser AI (Chrome Prompt API) is not supported in this browser.')
  }

  const { status } = await getBrowserAiAvailability()
  if (status === 'unavailable') {
    throw new Error('Browser AI model is unavailable on this device or Chrome Prompt API is disabled.')
  }

  const needsDownload = status === 'downloadable' || status === 'downloading'
  if (needsDownload && activeSessionPromise) {
    return activeSessionPromise
  }

  const startedAt = Date.now()

  const run = async (): Promise<LanguageModelSession> => {
    try {
      if (needsDownload) {
        activePhase = 'downloading'
        activePercent = 0
        options.onStatusChange?.('downloading', 0)
        upsertBrowserDownload({
          id: BROWSER_AI_DOWNLOAD_ID,
          kind: 'browser-ai',
          title: 'Gemini Nano',
          subtitle: 'Browser AI · Local',
          status: 'running',
          phase: 'download',
          percent: 0,
          detail: '0%',
          startedAt,
        })
        if (options.openProgressPopover) {
          requestOpenDownloadCenter()
        }
      }

      const createOptions: LanguageModelCreateOptions = {
        signal: options.signal,
      }
      if (options.systemPrompt) {
        createOptions.initialPrompts = [{ role: 'system', content: options.systemPrompt }]
        createOptions.systemPrompt = options.systemPrompt
      }
      if (typeof options.temperature === 'number') {
        createOptions.temperature = options.temperature
      }
      if (needsDownload) {
        createOptions.monitor = (monitor) => {
          monitor.addEventListener('downloadprogress', (event) => {
            const loaded = typeof event.loaded === 'number' && Number.isFinite(event.loaded) ? event.loaded : 0
            const percent = Math.min(100, Math.max(0, Math.round(loaded * 100)))
            activePercent = percent
            if (percent >= 100) {
              activePhase = 'preparing'
              options.onStatusChange?.('preparing', 100)
              upsertBrowserDownload({
                id: BROWSER_AI_DOWNLOAD_ID,
                kind: 'browser-ai',
                title: 'Gemini Nano',
                subtitle: 'Browser AI · Local',
                status: 'running',
                phase: 'prepare',
                percent: undefined,
                detail: '100%',
                startedAt,
              })
            } else {
              activePhase = 'downloading'
              options.onStatusChange?.('downloading', percent)
              upsertBrowserDownload({
                id: BROWSER_AI_DOWNLOAD_ID,
                kind: 'browser-ai',
                title: 'Gemini Nano',
                subtitle: 'Browser AI · Local',
                status: 'running',
                phase: 'download',
                percent,
                detail: `${percent}%`,
                startedAt,
              })
            }
          })
        }
      }

      const session = await api.create(createOptions)
      const reportedWindow = (session as { contextWindow?: unknown; inputQuota?: unknown }).contextWindow ?? (session as { inputQuota?: unknown }).inputQuota
      if (typeof reportedWindow === 'number' && Number.isFinite(reportedWindow) && reportedWindow >= 512) {
        recordKnownContextWindow({ provider: 'browser-ai', model: 'gemini-nano' }, reportedWindow)
      }
      markLocalRuntimeWarmedUp('browser-ai')
      if (needsDownload) {
        removeBrowserDownload(BROWSER_AI_DOWNLOAD_ID)
      }
      options.onStatusChange?.('available', 100)
      return session
    } catch (err) {
      if (needsDownload) {
        removeBrowserDownload(BROWSER_AI_DOWNLOAD_ID)
      }
      throw err
    } finally {
      activePhase = null
      activePercent = undefined
      activeSessionPromise = null
    }
  }

  activeSessionPromise = run()
  return activeSessionPromise
}

export async function runBrowserAiCompletion(options: {
  messages: Array<Pick<AgentChatMessage, 'role' | 'content'>>
  temperature?: number
  redactionEngine?: RedactionEngine
  onDelta?: (delta: string) => void
  signal?: AbortSignal
}): Promise<AgentCompletionResponse> {
  const { messages, temperature, redactionEngine, onDelta, signal } = options
  const start = performance.now()

  const runAttempt = async (maxMessages: number, maxTotalChars: number): Promise<AgentCompletionResponse> => {
    const { systemPrompt, promptText } = buildCompactBrowserAiInput(messages, maxMessages, maxTotalChars)
    const session = await ensureBrowserAiSession({
      systemPrompt,
      temperature,
      signal,
    })

    try {
      let rawFull = ''
      let emitted = ''
      const unmasker = redactionEngine ? new StreamingUnmasker(redactionEngine.getSession()) : null

      if (typeof session.promptStreaming === 'function') {
        const stream = session.promptStreaming(promptText, { signal })
        let previousText = ''
        for await (const chunk of stream) {
          if (signal?.aborted) {
            throw new DOMException('The operation was aborted.', 'AbortError')
          }
          // Chrome's promptStreaming can yield either incremental deltas or cumulative text depending on channel/version
          const delta = chunk.startsWith(previousText) && previousText.length > 0 ? chunk.slice(previousText.length) : chunk
          previousText = chunk.startsWith(previousText) ? chunk : previousText + chunk
          if (!delta) continue
          rawFull += delta
          if (onDelta) {
            const outChunk = unmasker ? unmasker.feed(delta) : delta
            if (outChunk) {
              emitted += outChunk
              onDelta(outChunk)
            }
          }
        }
        if (unmasker && onDelta) {
          const tail = unmasker.flush()
          if (tail) {
            emitted += tail
            onDelta(tail)
          }
        }
      } else {
        const result = await session.prompt(promptText, { signal })
        rawFull = result || ''
        const finalChunk = redactionEngine ? unmaskText(rawFull, redactionEngine.getSession()) : rawFull
        if (finalChunk && onDelta) {
          emitted = finalChunk
          onDelta(finalChunk)
        }
      }

      const content = redactionEngine ? unmaskText(rawFull, redactionEngine.getSession()) : emitted || rawFull
      return {
        id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `browser_ai_${Date.now()}`,
        content,
        latencyMs: Math.round(performance.now() - start),
      }
    } finally {
      session.destroy?.()
    }
  }

  try {
    return await runAttempt(8, 6000)
  } catch (err) {
    if (!signal?.aborted && isInputTooLargeError(err)) {
      return await runAttempt(3, 1800)
    }
    throw err
  }
}
