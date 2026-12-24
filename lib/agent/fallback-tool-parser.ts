import type { AgentToolCall } from './types'

const UNFENCED_TOOL_CALL_RE = /^(?:Tool(?:\s*\([^)\n]+\))?\s*:\s*)?(\{\s*"(?:name|tool)"\s*:\s*"[^"]+"[^\n]*\})\s*$/gm
const DSML_INVOKE_RE = /<[｜|]?\s*DSML\s*[｜|]?\s*invoke\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/[｜|]?\s*DSML\s*[｜|]?\s*invoke>/gi
const DSML_PARAM_RE = /<[｜|]?\s*DSML\s*[｜|]?\s*parameter\s+name="([^"]+)"(?:\s+string="(true|false)")?[^>]*>([\s\S]*?)<\/[｜|]?\s*DSML\s*[｜|]?\s*parameter>/gi
const DSML_WRAPPER_RE = /<[｜|]?\s*DSML\s*[｜|]?\s*(?:function_)?calls[^>]*>([\s\S]*?)<\/[｜|]?\s*DSML\s*[｜|]?\s*(?:function_)?calls>/gi
const DSML_ANY_TAG_RE = /<[｜|]?\s*DSML\s*[｜|]?[\s\S]*?(?:<\/[｜|]?\s*DSML\s*[｜|]?\s*(?:function_)?(?:calls|invoke|parameter)>|$)/gi
const XML_TOOL_CALLS_WRAPPER_RE = /<tool_calls(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>([\s\S]*?)<\/tool_calls(?::[a-zA-Z0-9_-]+)?>/gi
const XML_TOOL_CALL_RE = /<tool_call(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>([\s\S]*?)<\/tool_call(?::[a-zA-Z0-9_-]+)?>/gi
const XML_ARG_PAIR_RE =
  /<arg_key(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>([\s\S]*?)<\/arg_key(?::[a-zA-Z0-9_-]+)?>\s*<arg_value(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>([\s\S]*?)<\/arg_value(?::[a-zA-Z0-9_-]+)?>/gi
const XML_TOOL_BLOCK_OR_UNCLOSED_RE = /<(?:tool_calls|tool_call)(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>[\s\S]*?(?:<\/(?:tool_calls|tool_call)(?::[a-zA-Z0-9_-]+)?>|$)/gi
const XML_ARG_OR_ORPHAN_TAG_RE =
  /<(?:arg_key|arg_value)(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>[\s\S]*?(?:<\/(?:arg_key|arg_value)(?::[a-zA-Z0-9_-]+)?>|$)|<\/?(?:tool_calls|tool_call|arg_key|arg_value)(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>|<\/?(?:tool_calls|tool_call|arg_key|arg_value)(?::[a-zA-Z0-9_-]+)?[^>]*$/gi

const CROSS_MODE_TOOL_EQUIVALENTS: Readonly<Record<string, readonly string[]>> = {
  find_commits: ['yggit_search_commits', 'yggit_list_loaded_commits'],
  search_commits: ['yggit_search_commits', 'find_commits', 'yggit_list_loaded_commits'],
  git_log: ['yggit_search_commits', 'find_commits', 'yggit_list_loaded_commits', 'get_recent_commits'],
  git_history: ['yggit_search_commits', 'find_commits', 'yggit_list_loaded_commits', 'get_recent_commits'],
  list_commits: ['yggit_list_loaded_commits', 'get_recent_commits', 'yggit_search_commits', 'find_commits'],
  get_recent_commits: ['yggit_list_loaded_commits', 'yggit_search_commits'],
  get_commit_details: ['yggit_read_git_diff', 'yggit_search_commits'],
  get_commit: ['get_commit_details', 'yggit_read_git_diff', 'yggit_search_commits', 'find_commits'],
  show_commit: ['get_commit_details', 'yggit_read_git_diff', 'yggit_search_commits', 'find_commits'],
  git_show: ['get_commit_details', 'yggit_read_git_diff', 'yggit_search_commits', 'find_commits'],
  git_diff: ['yggit_read_git_diff', 'get_commit_details'],
  get_branches: ['yggit_list_git_branches', 'yggit_audit_branches'],
  list_branches: ['get_branches', 'yggit_list_git_branches', 'yggit_audit_branches'],
  git_branch: ['get_branches', 'yggit_list_git_branches', 'yggit_audit_branches'],
  git_status: ['yggit_get_project_context', 'get_repo_status'],
}

function resolveAllowedToolName(rawName: string, allowedToolNames: Set<string>): string | null {
  const clean = rawName.trim()
  if (!clean) return null
  if (allowedToolNames.has(clean)) return clean
  const equivalents = CROSS_MODE_TOOL_EQUIVALENTS[clean]
  if (equivalents) {
    for (const candidate of equivalents) {
      if (allowedToolNames.has(candidate)) return candidate
    }
  }
  if (!clean.startsWith('yggit_') && allowedToolNames.has(`yggit_${clean}`)) {
    return `yggit_${clean}`
  }
  if (clean.startsWith('yggit_') && allowedToolNames.has(clean.slice('yggit_'.length))) {
    return clean.slice('yggit_'.length)
  }
  return null
}

function coerceXmlArgValue(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (trimmed === 'null') return null
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (Number.isFinite(num)) return num
  }
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed) as unknown
    } catch {
      return trimmed
    }
  }
  return trimmed
}

function parseXmlToolCalls(body: string, allowedToolNames: Set<string>, startIndex: number, toolParamNames?: ReadonlyMap<string, readonly string[]>): AgentToolCall[] {
  const results: AgentToolCall[] = []
  XML_TOOL_CALL_RE.lastIndex = 0
  let callMatch: RegExpExecArray | null
  while ((callMatch = XML_TOOL_CALL_RE.exec(body)) !== null) {
    const inner = (callMatch[1] || '').trim()
    if (!inner) continue
    XML_ARG_PAIR_RE.lastIndex = 0
    const firstArgIdx = inner.search(/<arg_key(?::[a-zA-Z0-9_-]+)?(?:\s[^>]*)?>/i)
    if (firstArgIdx === -1) {
      const parsedFallback = parseToolBlockBody(inner, allowedToolNames, startIndex + results.length, toolParamNames)
      if (parsedFallback.length > 0) {
        results.push(...parsedFallback)
      }
      continue
    }
    const rawName = inner.slice(0, firstArgIdx).trim()
    const name = rawName ? resolveAllowedToolName(rawName, allowedToolNames) : null
    if (!name) continue
    const args: Record<string, unknown> = {}
    let pairMatch: RegExpExecArray | null
    while ((pairMatch = XML_ARG_PAIR_RE.exec(inner)) !== null) {
      const key = (pairMatch[1] || '').trim()
      if (!key) continue
      args[key] = coerceXmlArgValue(pairMatch[2] ?? '')
    }
    results.push({
      id: `fallback_xml_${Date.now()}_${startIndex + results.length}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    })
  }
  return results
}

function parseDsmlInvokes(body: string, allowedToolNames: Set<string>, startIndex: number): AgentToolCall[] {
  const results: AgentToolCall[] = []
  DSML_INVOKE_RE.lastIndex = 0
  let invokeMatch: RegExpExecArray | null
  while ((invokeMatch = DSML_INVOKE_RE.exec(body)) !== null) {
    const rawName = invokeMatch[1]?.trim() || ''
    const name = rawName ? resolveAllowedToolName(rawName, allowedToolNames) : null
    const inner = invokeMatch[2] || ''
    if (!name) continue
    const args: Record<string, unknown> = {}
    DSML_PARAM_RE.lastIndex = 0
    let paramMatch: RegExpExecArray | null
    while ((paramMatch = DSML_PARAM_RE.exec(inner)) !== null) {
      const key = paramMatch[1]?.trim()
      const isStringFlag = paramMatch[2]
      const rawVal = paramMatch[3] ?? ''
      if (!key) continue
      if (isStringFlag === 'false') {
        const trimmed = rawVal.trim()
        try {
          args[key] = JSON.parse(trimmed) as unknown
        } catch {
          args[key] = trimmed
        }
      } else {
        args[key] = rawVal
      }
    }
    results.push({
      id: `fallback_dsml_${Date.now()}_${startIndex + results.length}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    })
  }
  return results
}

/**
 * Extracts structured tool calls from fenced text blocks (e.g. `tool_code`, `tool_call`, `json`)
 * or standalone `Tool: {"name": ..., "arguments": ...}` JSON lines emitted by models without native `tool_calls`.
 */
export function parseFallbackToolCalls(
  content: string,
  allowedToolNames: Set<string>,
  toolParamNames?: ReadonlyMap<string, readonly string[]>
): { toolCalls: AgentToolCall[]; cleanedContent: string } {
  if (!content || allowedToolNames.size === 0) {
    return { toolCalls: [], cleanedContent: content }
  }

  const toolCalls: AgentToolCall[] = []
  const fenceRegex = /```(?:tool_code|tool_call|function_call|tool|json)?\s*\n([\s\S]*?)```/gi

  const afterFences = content.replace(fenceRegex, (fullMatch, body: string) => {
    const trimmedBody = body.trim()
    if (!trimmedBody) return fullMatch

    const parsedFromBlock = parseToolBlockBody(trimmedBody, allowedToolNames, toolCalls.length, toolParamNames)
    if (parsedFromBlock.length > 0) {
      toolCalls.push(...parsedFromBlock)
      return ''
    }
    return fullMatch
  })

  // Handle unclosed trailing tool_code / tool_call / function_call fence emitted by small models at EOF.
  const unclosedFenceRegex = /```\s*(?:tool_code|tool_call|function_call|tool)\b\s*\n([\s\S]*)$/i
  const afterUnclosedFence = afterFences.replace(unclosedFenceRegex, (fullMatch, body: string) => {
    const trimmedBody = body.trim()
    if (!trimmedBody) return fullMatch

    const parsedFromBlock = parseToolBlockBody(trimmedBody, allowedToolNames, toolCalls.length, toolParamNames)
    if (parsedFromBlock.length > 0) {
      toolCalls.push(...parsedFromBlock)
      return ''
    }
    return fullMatch
  })

  // Handle DeepSeek DSML XML invoke blocks and namespaced XML tool_calls/tool_call blocks (<tool_calls:hex><tool_call:hex>...)
  const afterDsml = afterUnclosedFence
    .replace(DSML_WRAPPER_RE, (fullMatch, body: string) => {
      const dsmlCalls = parseDsmlInvokes(body, allowedToolNames, toolCalls.length)
      if (dsmlCalls.length > 0) {
        toolCalls.push(...dsmlCalls)
        return ''
      }
      return fullMatch
    })
    .replace(DSML_INVOKE_RE, (fullMatch, name: string, inner: string) => {
      const dsmlCalls = parseDsmlInvokes(`<｜DSML｜ invoke name="${name}">${inner}</｜DSML｜ invoke>`, allowedToolNames, toolCalls.length)
      if (dsmlCalls.length > 0) {
        toolCalls.push(...dsmlCalls)
        return ''
      }
      return fullMatch
    })
    .replace(XML_TOOL_CALLS_WRAPPER_RE, (fullMatch, body: string) => {
      const xmlCalls = parseXmlToolCalls(body, allowedToolNames, toolCalls.length, toolParamNames)
      if (xmlCalls.length > 0) {
        toolCalls.push(...xmlCalls)
        return ''
      }
      return fullMatch
    })
    .replace(XML_TOOL_CALL_RE, (fullMatch) => {
      const xmlCalls = parseXmlToolCalls(fullMatch, allowedToolNames, toolCalls.length, toolParamNames)
      if (xmlCalls.length > 0) {
        toolCalls.push(...xmlCalls)
        return ''
      }
      return fullMatch
    })

  const cleaned = afterDsml
    .replace(UNFENCED_TOOL_CALL_RE, (fullMatch, jsonBody: string) => {
      const parsedFromLine = parseToolBlockBody(jsonBody.trim(), allowedToolNames, toolCalls.length, toolParamNames)
      if (parsedFromLine.length > 0) {
        toolCalls.push(...parsedFromLine)
        return ''
      }
      return fullMatch
    })
    .trim()

  return { toolCalls, cleanedContent: stripToolCodeBlocks(cleaned) }
}

/**
 * Strips any remaining `tool_code` / `tool_call` / `function_call` fenced blocks
 * or standalone `Tool: {"name": ...}` lines so raw tool syntax is never shown to the user.
 */
export function stripToolCodeBlocks(content: string): string {
  if (!content) return content
  return content
    .replace(/```\s*(?:tool_code|tool_call|function_call)\b[\s\S]*?```/gi, '')
    .replace(/```\s*(?:tool_code|tool_call|function_call)\b[\s\S]*$/i, '')
    .replace(DSML_ANY_TAG_RE, '')
    .replace(XML_TOOL_BLOCK_OR_UNCLOSED_RE, '')
    .replace(XML_ARG_OR_ORPHAN_TAG_RE, '')
    .replace(/^\s*Tool(?:\s*\([^)\n]+\))?\s*:\s*\{\s*"(?:name|tool)"\s*:[^\n]*$/gm, '')
    .replace(/^\s*(?:Assistant|助理|助手)\s*[:：]\s*/i, '')
    .trim()
}

function tryParseJsonWithRepair(raw: string): unknown | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    // Attempt balanced prefix extraction (trailing backticks/text) or missing closing brace repair.
  }

  let candidate = trimmed.replace(/,\s*([}\]])/g, '$1')
  const stack: string[] = []
  let inString = false
  let escaped = false
  let firstOpenIdx = -1

  for (let i = 0; i < candidate.length; i++) {
    const ch = candidate[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      if (firstOpenIdx === -1) firstOpenIdx = i
      stack.push('}')
    } else if (ch === '[') {
      if (firstOpenIdx === -1) firstOpenIdx = i
      stack.push(']')
    } else if (ch === '}' || ch === ']') {
      if (stack.length > 0 && stack[stack.length - 1] === ch) {
        stack.pop()
        if (stack.length === 0 && firstOpenIdx !== -1) {
          const balancedSlice = candidate.slice(firstOpenIdx, i + 1).replace(/,\s*([}\]])/g, '$1')
          try {
            return JSON.parse(balancedSlice) as unknown
          } catch {
            return undefined
          }
        }
      }
    }
  }

  if (inString || stack.length === 0 || stack.length > 6) {
    return undefined
  }

  candidate = candidate.replace(/,\s*$/, '') + stack.reverse().join('')
  candidate = candidate.replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(candidate) as unknown
  } catch {
    return undefined
  }
}

function parseToolBlockBody(body: string, allowedToolNames: Set<string>, startIndex: number, toolParamNames?: ReadonlyMap<string, readonly string[]>): AgentToolCall[] {
  const results: AgentToolCall[] = []
  const normalizedBody = body
    .replace(/^(?:\s*`{1,3}\s*\r?\n)+/, '')
    .replace(/(?:\r?\n\s*`{1,3})+\s*$/, '')
    .trim()
  if (!normalizedBody) return results

  // 1. Try JSON object or array: {"name": "...", "arguments": {...}} or {"tool": "...", "args": {...}}
  if (normalizedBody.startsWith('{') || normalizedBody.startsWith('[')) {
    const parsed = tryParseJsonWithRepair(normalizedBody)
    if (parsed !== undefined) {
      const items = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of items) {
        if (!item || typeof item !== 'object') continue
        const obj = item as Record<string, unknown>
        const rawName = typeof obj.name === 'string' ? obj.name : typeof obj.tool === 'string' ? obj.tool : ''
        const name = rawName ? resolveAllowedToolName(rawName, allowedToolNames) : null
        if (!name) continue
        const rawArgs = obj.arguments ?? obj.args ?? obj.params ?? {}
        const repairedRawArgs = typeof rawArgs === 'string' ? (tryParseJsonWithRepair(rawArgs) ?? rawArgs) : rawArgs
        const argsStr = typeof repairedRawArgs === 'string' ? repairedRawArgs : JSON.stringify(repairedRawArgs)
        results.push({
          id: `fallback_tc_${Date.now()}_${startIndex + results.length}`,
          type: 'function',
          function: { name, arguments: argsStr },
        })
      }
      if (results.length > 0) return results
    }
  }

  // 2. Try line-by-line function call or bare tool name: e.g. `get_branches` or `get_branches()` or `find_commits(query="fix")`
  const lines = normalizedBody
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  for (const line of lines) {
    // Match `tool_name` or `tool_name(...)` or `print(tool_name(...))`
    const unwrapped = line.replace(/^print\((.*)\)$/, '$1').trim()
    const match = unwrapped.match(/^([a-zA-Z_][a-zA-Z0-9_]*)(?:\(([\s\S]*)\))?;?$/)
    if (!match) continue

    const rawName = match[1]
    const name = rawName ? resolveAllowedToolName(rawName, allowedToolNames) : null
    if (!name) continue

    const rawArgs = (match[2] || '').trim()
    const argsObj = parseKeywordOrJsonArgs(rawArgs, toolParamNames?.get(name))
    results.push({
      id: `fallback_tc_${Date.now()}_${startIndex + results.length}`,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(argsObj),
      },
    })
  }

  return results
}

function parseLiteralArg(token: string): unknown {
  const trimmed = token.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

function parseKeywordOrJsonArgs(rawArgs: string, paramNames?: readonly string[]): Record<string, unknown> {
  if (!rawArgs) return {}
  if (rawArgs.startsWith('{')) {
    const parsed = tryParseJsonWithRepair(rawArgs)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  }

  const result: Record<string, unknown> = {}
  const kwRegex = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(true|false|\d+(?:\.\d+)?))/g
  let match: RegExpExecArray | null
  while ((match = kwRegex.exec(rawArgs)) !== null) {
    const key = match[1]
    if (match[2] !== undefined) result[key] = match[2]
    else if (match[3] !== undefined) result[key] = match[3]
    else if (match[4] === 'true') result[key] = true
    else if (match[4] === 'false') result[key] = false
    else if (match[4] !== undefined) result[key] = Number(match[4])
  }
  if (Object.keys(result).length > 0 || !paramNames || paramNames.length === 0) {
    return result
  }

  // Fallback for positional literal calls emitted by compact models (e.g. `sync_branch("master")`).
  const positional = rawArgs.match(/(?:"[^"]*"|'[^']*'|[^,\s]+)/g) || []
  for (let i = 0; i < positional.length && i < paramNames.length; i++) {
    result[paramNames[i]] = parseLiteralArg(positional[i])
  }
  return result
}
