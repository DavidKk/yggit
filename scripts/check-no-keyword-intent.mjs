#!/usr/bin/env node
/**
 * Guardrail check: forbid keyword/regex-based user intent recognition inside agent code.
 * Usage: node scripts/check-no-keyword-intent.mjs [optional file paths...]
 *
 * Why this exists:
 * Docs alone are often skipped during rapid edits. Wiring this check into `pnpm intent:check`,
 * `lint-staged` (pre-commit), and `ok:ci` ensures agents and developers cannot reintroduce
 * brittle keyword/regex intent classifiers silently.
 */

import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const TARGET_DIRS = ['lib/agent', 'services/agent']
const SOURCE_EXT_RE = /\.(ts|tsx|js|mjs)$/
const TEST_FILE_RE = /\.(spec|test)\.(ts|tsx|js|mjs)$/

// Explicitly audited non-intent files (output parsers, security sandboxes, tokenizers, redactors).
// Keep this list small and justify every entry.
const EXEMPT_FILES = new Map([
  ['lib/agent/agent-reply-fallback.ts', 'Inspects LLM assistant output (hallucinated cards, stall fillers, provider errors), not user intent'],
  ['lib/agent/fallback-tool-parser.ts', 'Parses raw LLM tool-call output formats (XML/DSML/Tool(...))'],
  ['lib/agent/episode-distiller.ts', 'Redacts secrets and extracts file/branch mentions for memory persistence'],
  ['lib/agent/git-command-classifier.ts', 'Deterministic shell command safety sandbox classifier'],
  ['lib/agent/branch-pattern-matcher.ts', 'Matches Git branch globs/names, not natural-language user intent'],
  ['lib/agent/quick-mr-edge.ts', 'Matches config/lockfile paths for MR summaries'],
  ['lib/agent/tool-bm25.ts', 'Unicode/CJK tokenizer for L0 BM25 tool retrieval'],
  ['lib/agent/permissions.ts', 'Static tool-name risk classification and localized approval copy'],
  ['lib/agent/approval-summary.ts', 'Formats approval card summaries from structured tool names/args'],
  ['lib/agent/useWorkdeskProactiveReminder.ts', 'Checks structured/localized Workdesk card summary strings, not user prompts'],
  ['lib/agent/project-categorizer.ts', 'Pending migration: static repository path/name grouping rules (not user intent)'],
  ['lib/agent/branch-namer.ts', 'Deterministic branch-name prefix suggestion helper (Conventional Commit prefix fallback, not agent routing intent)'],
])

// Forbidden identifier names commonly introduced for keyword intent classification.
const FORBIDDEN_SYMBOL_RE =
  /\b(?:TOOL_INTENT_GROUPS|[A-Z0-9_]*INTENT[A-Z0-9_]*_RE|[A-Z0-9_]*_CUES_RE|EXPLICIT_CLEANUP_RE|NEGATED_CLEANUP_RE|EXPLICIT_MUTATE_RE|AFFIRMATIVE_REPLY_RE|DEICTIC_RECALL_RE)\b/

// Natural-language CJK intent/action verbs inside regex literals.
const CJK_INTENT_REGEX_RE =
  /\/(?![/*])[^/\n\\]*(?:\\.|[^/\n\\])*(?:删除|删掉|清理|清除|移除|丢弃|合并|合入|同步|拉取|切换|分组|整理|归类|批量|停一下|算了|取消|别查|不用查|不要查|刚才|刚刚|不要删|别删|确认|确定|执行|打开|回滚|撤销|撤回|重置|暂存|分支|项目|仓库|设置|主题|冲突|工作台)[^/\n]*\/[gimsuy]*/

// Keyword `.includes('...')` check on common user-prompt variables.
const PROMPT_INCLUDES_RE = /\b(?:prompt|userPrompt|lowerPrompt|promptLower|trimmedPrompt)\s*\.includes\(\s*['"`]/

function walkFiles(dirAbs, out = []) {
  if (!fs.existsSync(dirAbs)) return out
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name)
    const rel = path.relative(ROOT, full).replace(/\\/g, '/')
    if (entry.isDirectory()) {
      if (entry.name === 'generated' || entry.name === 'node_modules') continue
      walkFiles(full, out)
    } else if (SOURCE_EXT_RE.test(entry.name) && !TEST_FILE_RE.test(entry.name)) {
      out.push({ abs: full, rel })
    }
  }
  return out
}

function stripCommentsAndStringsForSymbols(line) {
  return line.replace(/\/\/.*$/, '')
}

function stripStringLiterals(line) {
  return line
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
}

function scanFile(absPath, relPath) {
  if (EXEMPT_FILES.has(relPath)) return []
  const content = fs.readFileSync(absPath, 'utf8')
  const lines = content.split(/\r?\n/)
  const violations = []
  let inBlockComment = false

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]
    let line = rawLine
    if (inBlockComment) {
      const endIdx = line.indexOf('*/')
      if (endIdx === -1) continue
      line = line.slice(endIdx + 2)
      inBlockComment = false
    }
    const blockStart = line.indexOf('/*')
    if (blockStart !== -1) {
      const blockEnd = line.indexOf('*/', blockStart + 2)
      if (blockEnd === -1) {
        line = line.slice(0, blockStart)
        inBlockComment = true
      } else {
        line = line.slice(0, blockStart) + line.slice(blockEnd + 2)
      }
    }
    const codeLine = stripCommentsAndStringsForSymbols(line)
    if (!codeLine.trim()) continue

    const symMatch = FORBIDDEN_SYMBOL_RE.exec(codeLine)
    if (symMatch) {
      violations.push({
        file: relPath,
        line: i + 1,
        rule: 'forbidden-intent-regex-symbol',
        detail: `Found forbidden intent heuristic symbol "${symMatch[0]}"`,
      })
      continue
    }

    const regexScanLine = stripStringLiterals(codeLine)
    if (CJK_INTENT_REGEX_RE.test(regexScanLine)) {
      violations.push({
        file: relPath,
        line: i + 1,
        rule: 'cjk-intent-regex',
        detail: `Found natural-language CJK keyword regex: ${codeLine.trim().slice(0, 120)}`,
      })
      continue
    }

    if (PROMPT_INCLUDES_RE.test(codeLine)) {
      // Allow single-alias entity matching (`promptLower.includes(alias)`) — only flag hardcoded string literals.
      violations.push({
        file: relPath,
        line: i + 1,
        rule: 'prompt-keyword-includes',
        detail: `Found hardcoded prompt keyword check: ${codeLine.trim().slice(0, 120)}`,
      })
    }
  }

  return violations
}

function collectTargets() {
  const cliArgs = process.argv.slice(2).filter(Boolean)
  if (cliArgs.length > 0) {
    const out = []
    for (const arg of cliArgs) {
      const abs = path.resolve(ROOT, arg)
      const rel = path.relative(ROOT, abs).replace(/\\/g, '/')
      if (!TARGET_DIRS.some((dir) => rel.startsWith(`${dir}/`))) continue
      if (rel.includes('/generated/') || !SOURCE_EXT_RE.test(rel) || TEST_FILE_RE.test(rel)) continue
      if (fs.existsSync(abs)) out.push({ abs, rel })
    }
    return out
  }
  const all = []
  for (const dir of TARGET_DIRS) {
    walkFiles(path.join(ROOT, dir), all)
  }
  return all
}

const targets = collectTargets()
const violations = targets.flatMap((t) => scanFile(t.abs, t.rel))

if (violations.length > 0) {
  console.error('[intent:check] Detected keyword/regex user intent recognition (disallowed in lib/agent & services/agent):')
  for (const v of violations) {
    console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.detail}`)
  }
  console.error('\nFix: Use structured LLM output, explicit UI bindings, tool schema/BM25 retrieval, or runtime permission gates instead.')
  process.exit(1)
}

console.log(`[intent:check] OK (${targets.length} file(s) scanned, 0 keyword-intent violations).`)
