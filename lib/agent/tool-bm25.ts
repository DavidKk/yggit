import { getToolSearchAliases } from './tool-aliases'
import type { ToolSearchIndexEntry } from './tool-retrieval-types'
import type { AgentToolDefinition } from './types'

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/
const TOKEN_RUN_RE = /[a-z0-9]+|[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/gi
const ASCII_STOP_WORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'the', 'to'])

export interface Bm25ScoreResult {
  name: string
  bm25: number
  normalizedBm25: number
  exactNameHit: boolean
}

function splitCamelAndSnake(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
}

/**
 * Deterministic zero-dependency multilingual tokenizer.
 * Splits ASCII camelCase/snake_case tokens and produces CJK unigrams + bigrams for robust recall.
 */
export function tokenizeForToolSearch(text: string): string[] {
  const expanded = splitCamelAndSnake(text).toLowerCase()
  const runs = expanded.match(TOKEN_RUN_RE)
  if (!runs) return []

  const tokens: string[] = []
  for (const run of runs) {
    if (CJK_CHAR_RE.test(run)) {
      const chars = Array.from(run)
      for (let i = 0; i < chars.length; i += 1) {
        tokens.push(chars[i])
        if (i + 1 < chars.length) {
          tokens.push(`${chars[i]}${chars[i + 1]}`)
        }
      }
      continue
    }
    if (run.length >= 2 && !ASCII_STOP_WORDS.has(run)) {
      tokens.push(run)
    }
  }
  return tokens
}

function buildParametersSummaryText(tool: AgentToolDefinition): string {
  const properties = tool.function.parameters?.properties as Record<string, { description?: unknown; enum?: unknown }> | undefined
  if (!properties || typeof properties !== 'object') return ''
  const parts: string[] = []
  for (const [paramName, prop] of Object.entries(properties)) {
    const desc = typeof prop?.description === 'string' ? prop.description.trim() : ''
    const enumPart = Array.isArray(prop?.enum) && prop.enum.length > 0 ? prop.enum.join(' ') : ''
    parts.push([paramName, desc, enumPart].filter(Boolean).join(' '))
  }
  return parts.join('\n')
}

export function buildToolRetrievalText(tool: AgentToolDefinition, prebuiltMap?: ReadonlyMap<string, ToolSearchIndexEntry>): string {
  const prebuilt = prebuiltMap?.get(tool.function.name)
  const aliases = prebuilt ? prebuilt.aliases : getToolSearchAliases(tool.function.name)
  const description = prebuilt?.description || tool.function.description || ''
  const paramsText = prebuilt?.parametersText || buildParametersSummaryText(tool)
  const spacedName = splitCamelAndSnake(tool.function.name)
  return [tool.function.name, spacedName, description, paramsText, aliases.join(' ')].filter(Boolean).join('\n')
}

/**
 * Rank live tools against a natural-language query using Okapi BM25 plus explicit tool-name boost.
 * Works identically across browser Edge mode and server Node mode without any model runtime.
 */
export function rankToolsWithBm25(query: string, liveTools: AgentToolDefinition[], prebuiltEntries: readonly ToolSearchIndexEntry[] = []): Bm25ScoreResult[] {
  if (liveTools.length === 0) return []

  const prebuiltMap = new Map<string, ToolSearchIndexEntry>(prebuiltEntries.map((entry) => [entry.name, entry]))
  const queryTokens = tokenizeForToolSearch(query)
  const uniqueQueryTokens = Array.from(new Set(queryTokens))
  const lowerQuery = query.toLowerCase()

  const docs = liveTools.map((tool) => {
    const tokens = tokenizeForToolSearch(buildToolRetrievalText(tool, prebuiltMap))
    const tf = new Map<string, number>()
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) || 0) + 1)
    }
    const nameLower = tool.function.name.toLowerCase()
    const exactNameHit = lowerQuery.includes(nameLower) || (nameLower.startsWith('yggit_') && lowerQuery.includes(nameLower.slice(6)))
    return { name: tool.function.name, length: tokens.length, tf, exactNameHit }
  })

  if (uniqueQueryTokens.length === 0) {
    return docs.map((d) => ({
      name: d.name,
      bm25: d.exactNameHit ? 10 : 0,
      normalizedBm25: d.exactNameHit ? 1 : 0,
      exactNameHit: d.exactNameHit,
    }))
  }

  const N = docs.length
  const avgDocLen = docs.reduce((acc, d) => acc + d.length, 0) / Math.max(N, 1)
  const k1 = 1.5
  const b = 0.75

  const idf = new Map<string, number>()
  for (const qt of uniqueQueryTokens) {
    let df = 0
    for (const d of docs) {
      if ((d.tf.get(qt) || 0) > 0) df += 1
    }
    idf.set(qt, Math.log(1 + (N - df + 0.5) / (df + 0.5)))
  }

  const rawScores = docs.map((d) => {
    let score = 0
    for (const qt of uniqueQueryTokens) {
      const freq = d.tf.get(qt) || 0
      if (freq === 0) continue
      const termIdf = idf.get(qt) || 0
      const denom = freq + k1 * (1 - b + b * (d.length / Math.max(avgDocLen, 1)))
      score += termIdf * ((freq * (k1 + 1)) / denom)
    }
    if (d.exactNameHit) {
      score += 8
    }
    return { name: d.name, bm25: score, exactNameHit: d.exactNameHit }
  })

  const maxScore = rawScores.reduce((mx, item) => Math.max(mx, item.bm25), 0)
  return rawScores
    .map((item) => ({
      name: item.name,
      bm25: item.bm25,
      normalizedBm25: maxScore > 0 ? item.bm25 / maxScore : 0,
      exactNameHit: item.exactNameHit,
    }))
    .sort((a, bScore) => bScore.bm25 - a.bm25 || a.name.localeCompare(bScore.name))
}
