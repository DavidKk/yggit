#!/usr/bin/env node
/**
 * Guardrail check: forbid raw native form controls (`<input>`, `<select>`, `<datalist>`, `<textarea>`)
 * outside `components/sk/**`.
 * Usage: node scripts/check-native-controls.mjs [optional file paths...]
 *
 * Why this exists:
 * Native OS form popups and unstyled controls break cross-platform visual consistency and theme fidelity.
 * Wiring this check into `pnpm ui:check`, `lint-staged` (pre-commit), and `ok:ci` ensures pages and
 * feature modules always compose shared primitives from `@/components/sk`.
 */

import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const TARGET_DIRS = ['app', 'components']
const ALLOWED_PREFIXES = ['components/sk/']
const SOURCE_EXT_RE = /\.(tsx|jsx)$/
const TEST_FILE_RE = /\.(spec|test)\.(tsx|jsx)$/

// Explicitly audited exemptions, restricted to specific tags with documented rationale.
// Keep this list minimal and justify every entry.
const EXEMPT_FILES = new Map([
  [
    'components/git/agent/settings/SkillMarkdownComposer.tsx',
    {
      allowedTags: new Set(['input']),
      reason: 'Hidden `<input type="file" className="hidden">` triggered by a custom sk Button (no shared FileInput primitive yet)',
    },
  ],
  [
    'components/homepage/YggitOfficialPreview.tsx',
    {
      allowedTags: new Set(['input']),
      reason: 'Homepage visual preview studio uses bespoke dark-slate `type="range"` sliders',
    },
  ],
  [
    'components/homepage/LivingTreeCanvas.tsx',
    {
      allowedTags: new Set(['input']),
      reason: 'Homepage canvas inspector uses a bespoke `type="range"` slider',
    },
  ],
  [
    'components/homepage/StudioEditorSection.tsx',
    {
      allowedTags: new Set(['input']),
      reason: 'Homepage studio editor defines a local styled `type="range"` slider',
    },
  ],
])

const NATIVE_CONTROL_RE = /<(input|select|datalist|textarea)(?=\s|\/|>|$)/g

function walkFiles(dirAbs, out = []) {
  if (!fs.existsSync(dirAbs)) return out
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name)
    const rel = path.relative(ROOT, full).replace(/\\/g, '/')
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue
      walkFiles(full, out)
    } else if (SOURCE_EXT_RE.test(entry.name) && !TEST_FILE_RE.test(entry.name)) {
      out.push({ abs: full, rel })
    }
  }
  return out
}

function isAllowedPath(relPath) {
  return ALLOWED_PREFIXES.some((prefix) => relPath.startsWith(prefix))
}

function isTargetPath(relPath) {
  return TARGET_DIRS.some((dir) => relPath === dir || relPath.startsWith(`${dir}/`))
}

function stripCommentsAndStrings(line) {
  return line
    .replace(/\/\/.*$/, '')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
}

function scanFile(absPath, relPath) {
  if (isAllowedPath(relPath)) return []
  const exemption = EXEMPT_FILES.get(relPath)
  const content = fs.readFileSync(absPath, 'utf8')
  const lines = content.split(/\r?\n/)
  const violations = []
  let inBlockComment = false

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i]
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

    const sanitized = stripCommentsAndStrings(line)
    if (!sanitized.trim()) continue

    NATIVE_CONTROL_RE.lastIndex = 0
    let match
    while ((match = NATIVE_CONTROL_RE.exec(sanitized)) !== null) {
      const tag = match[1]
      if (exemption?.allowedTags.has(tag)) continue
      violations.push({
        file: relPath,
        line: i + 1,
        tag,
        snippet: line.trim().slice(0, 120),
      })
    }
  }

  return violations
}

function main() {
  const cliArgs = process.argv.slice(2).filter(Boolean)
  let targets = []
  if (cliArgs.length > 0) {
    targets = cliArgs
      .map((arg) => {
        const abs = path.resolve(ROOT, arg)
        const rel = path.relative(ROOT, abs).replace(/\\/g, '/')
        return { abs, rel }
      })
      .filter(({ abs, rel }) => fs.existsSync(abs) && isTargetPath(rel) && SOURCE_EXT_RE.test(rel) && !TEST_FILE_RE.test(rel))
  } else {
    for (const dir of TARGET_DIRS) {
      walkFiles(path.join(ROOT, dir), targets)
    }
  }

  const allViolations = []
  for (const target of targets) {
    allViolations.push(...scanFile(target.abs, target.rel))
  }

  if (allViolations.length > 0) {
    console.error(`[ui:check] FAILED: found ${allViolations.length} raw native form control violation(s):`)
    for (const v of allViolations) {
      console.error(`  - ${v.file}:${v.line} [<${v.tag}>] ${v.snippet}`)
    }
    console.error('\nUse shared primitives from `@/components/sk` (`TextInput`, `Textarea`, `Select`, `Combobox`, `Checkbox`, `Radio`, `CustomScrollTextarea`).')
    console.error('Only `components/sk/**` may render raw native form tags. If genuinely unavoidable, document an exemption in `scripts/check-native-controls.mjs`.')
    process.exit(1)
  }

  console.log(`[ui:check] OK (${targets.length} file(s) scanned, 0 raw native control violations).`)
}

main()
