import { getToolSearchAliases } from './tool-aliases'
import type { ToolSearchIndexEntry } from './tool-retrieval-types'
import type { AgentToolDefinition } from './types'

const CJK_RUN_SOURCE = '[\\u3400-\\u4dbf\\u4e00-\\u9fff\\u3040-\\u30ff\\u30fc\\uac00-\\ud7af\\u3130-\\u318f]'
const CJK_OR_NON_CJK_RE = new RegExp(`${CJK_RUN_SOURCE}+|[^\\u3400-\\u4dbf\\u4e00-\\u9fff\\u3040-\\u30ff\\u30fc\\uac00-\\ud7af\\u3130-\\u318f]+`, 'gu')
const CJK_CHAR_RE = new RegExp(CJK_RUN_SOURCE, 'u')
const UNICODE_WORD_RUN_RE = /[\p{L}\p{N}]+/gu

// Compact function-word stop list across Yggit's supported non-CJK languages (en/fr/de/es/pt-BR/ru).
const MULTILINGUAL_STOP_WORDS = new Set([
  // English
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'in',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'the',
  'to',
  // French / Spanish / Portuguese
  'de',
  'del',
  'des',
  'do',
  'dos',
  'du',
  'el',
  'em',
  'en',
  'et',
  'la',
  'las',
  'le',
  'les',
  'lo',
  'los',
  'na',
  'no',
  'os',
  'ou',
  'para',
  'por',
  'un',
  'una',
  'une',
  // German
  'das',
  'der',
  'die',
  'ein',
  'eine',
  'für',
  'mit',
  'und',
  'von',
  'zu',
  // Russian
  'в',
  'во',
  'для',
  'и',
  'из',
  'как',
  'на',
  'не',
  'но',
  'о',
  'от',
  'по',
  'с',
  'со',
  'у',
  'это',
])

export interface Bm25ScoreResult {
  name: string
  bm25: number
  normalizedBm25: number
  exactNameHit: boolean
}

function splitCamelAndSnake(text: string): string {
  return text.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replace(/[_-]+/g, ' ')
}

function foldDiacritics(word: string): string {
  return word
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
}

/**
 * Deterministic zero-dependency multilingual tokenizer covering all 10 Yggit locales
 * (`en`, `zh`, `cht`, `ja`, `fr`, `de`, `es`, `ru`, `pt-BR`, `ko`).
 * - CJK / Kana / Hangul runs emit unigrams + bigrams.
 * - Latin / accented Latin / Cyrillic words keep Unicode forms alongside NFKD accent-folded forms.
 */
export function tokenizeForToolSearch(text: string): string[] {
  const expanded = splitCamelAndSnake(text)
  const runs = expanded.match(UNICODE_WORD_RUN_RE)
  if (!runs) return []

  const tokens: string[] = []
  for (const rawRun of runs) {
    const segments = rawRun.match(CJK_OR_NON_CJK_RE)
    if (!segments) continue
    for (const seg of segments) {
      if (CJK_CHAR_RE.test(seg)) {
        const chars = Array.from(seg)
        for (let i = 0; i < chars.length; i += 1) {
          tokens.push(chars[i])
          if (i + 1 < chars.length) {
            tokens.push(`${chars[i]}${chars[i + 1]}`)
          }
        }
        continue
      }

      const lower = seg.toLowerCase()
      const folded = foldDiacritics(lower)
      if (lower.length < 2) continue
      if (MULTILINGUAL_STOP_WORDS.has(lower) || MULTILINGUAL_STOP_WORDS.has(folded)) continue

      tokens.push(lower)
      if (folded !== lower && folded.length >= 2) {
        tokens.push(folded)
      }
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

interface TokenizedBm25Doc {
  id: string
  length: number
  tf: Map<string, number>
  boost?: number
}

function scoreTokenizedDocsWithBm25(uniqueQueryTokens: readonly string[], docs: readonly TokenizedBm25Doc[]): Array<{ id: string; score: number }> {
  const N = docs.length
  if (N === 0) return []
  if (uniqueQueryTokens.length === 0) {
    return docs.map((d) => ({ id: d.id, score: d.boost ?? 0 }))
  }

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

  return docs.map((d) => {
    let score = 0
    for (const qt of uniqueQueryTokens) {
      const freq = d.tf.get(qt) || 0
      if (freq === 0) continue
      const termIdf = idf.get(qt) || 0
      const denom = freq + k1 * (1 - b + b * (d.length / Math.max(avgDocLen, 1)))
      score += termIdf * ((freq * (k1 + 1)) / denom)
    }
    if (d.boost) {
      score += d.boost
    }
    return { id: d.id, score }
  })
}

function buildTokenFreqMap(text: string): { length: number; tf: Map<string, number> } {
  const tokens = tokenizeForToolSearch(text)
  const tf = new Map<string, number>()
  for (const tok of tokens) {
    tf.set(tok, (tf.get(tok) || 0) + 1)
  }
  return { length: tokens.length, tf }
}

/**
 * Rank arbitrary multilingual text documents against a natural-language query using Okapi BM25.
 * Shared across episode recall, pattern deduplication, and cross-scope context routing.
 */
export function rankTextDocumentsWithBm25(query: string, documents: ReadonlyArray<{ id: string; text: string }>): Array<{ id: string; score: number }> {
  if (documents.length === 0) return []
  const uniqueQueryTokens = Array.from(new Set(tokenizeForToolSearch(query)))
  const docs: TokenizedBm25Doc[] = documents.map((doc) => {
    const { length, tf } = buildTokenFreqMap(doc.text)
    return { id: doc.id, length, tf }
  })
  return scoreTokenizedDocsWithBm25(uniqueQueryTokens, docs).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
}

/**
 * Rank live tools against a natural-language query using Okapi BM25 plus explicit tool-name boost.
 * Works identically across browser Edge mode and server Node mode without any model runtime.
 */
export function rankToolsWithBm25(query: string, liveTools: AgentToolDefinition[], prebuiltEntries: readonly ToolSearchIndexEntry[] = []): Bm25ScoreResult[] {
  if (liveTools.length === 0) return []

  const prebuiltMap = new Map<string, ToolSearchIndexEntry>(prebuiltEntries.map((entry) => [entry.name, entry]))
  const uniqueQueryTokens = Array.from(new Set(tokenizeForToolSearch(query)))
  const lowerQuery = query.toLowerCase()

  const docs = liveTools.map((tool) => {
    const { length, tf } = buildTokenFreqMap(buildToolRetrievalText(tool, prebuiltMap))
    const nameLower = tool.function.name.toLowerCase()
    const exactNameHit = lowerQuery.includes(nameLower) || (nameLower.startsWith('yggit_') && lowerQuery.includes(nameLower.slice(6)))
    return { id: tool.function.name, length, tf, exactNameHit, boost: exactNameHit ? 8 : 0 }
  })

  if (uniqueQueryTokens.length === 0) {
    return docs.map((d) => ({
      name: d.id,
      bm25: d.exactNameHit ? 10 : 0,
      normalizedBm25: d.exactNameHit ? 1 : 0,
      exactNameHit: d.exactNameHit,
    }))
  }

  const exactById = new Map(docs.map((d) => [d.id, d.exactNameHit]))
  const scored = scoreTokenizedDocsWithBm25(uniqueQueryTokens, docs)
  const maxScore = scored.reduce((mx, item) => Math.max(mx, item.score), 0)

  return scored
    .map((item) => ({
      name: item.id,
      bm25: item.score,
      normalizedBm25: maxScore > 0 ? item.score / maxScore : 0,
      exactNameHit: exactById.get(item.id) ?? false,
    }))
    .sort((a, bScore) => bScore.bm25 - a.bm25 || a.name.localeCompare(bScore.name))
}
