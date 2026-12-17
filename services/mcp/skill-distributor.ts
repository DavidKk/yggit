import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildYggitDiagnosticsSkillMarkdown, type ExternalAgentDistributionStatus, type ExternalCodingAgentId, YGGIT_DIAGNOSTIC_MCP_SERVER_KEY } from '@/lib/mcp/diagnostic-schemas'
import { isLoopbackHostname } from '@/lib/security/ssrf'

const CODEX_BLOCK_BEGIN = '# BEGIN YGGIT-DIAGNOSTICS MCP'
const CODEX_BLOCK_END = '# END YGGIT-DIAGNOSTICS MCP'

const ALL_AGENT_IDS: ExternalCodingAgentId[] = ['universal-agents', 'claude-code', 'cursor', 'codex', 'antigravity']

interface ResolvedAgentPaths {
  id: ExternalCodingAgentId
  label: string
  detectPaths: string[]
  skillFileAbs: string
  mcpConfigAbs: string | null
  mcpFormat: 'none' | 'claude-json' | 'cursor-json' | 'antigravity-json' | 'codex-toml'
}

export function isExternalCodingAgentId(value: unknown): value is ExternalCodingAgentId {
  return typeof value === 'string' && (ALL_AGENT_IDS as string[]).includes(value)
}

export function normalizeAndValidateLoopbackEndpoint(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid MCP endpoint URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('MCP endpoint must use http or https')
  }
  if (!isLoopbackHostname(parsed.hostname)) {
    throw new Error('Only loopback MCP endpoints (127.0.0.1 / localhost) are permitted for local distribution')
  }
  if (parsed.pathname !== '/api/mcp' || parsed.search || parsed.hash) {
    throw new Error('MCP endpoint path must be /api/mcp without query or fragment')
  }
  return parsed.toString()
}

function toTildePath(absPath: string, homeDir: string): string {
  const normalizedHome = path.resolve(homeDir)
  const normalizedTarget = path.resolve(absPath)
  if (normalizedTarget === normalizedHome) return '~'
  if (normalizedTarget.startsWith(`${normalizedHome}${path.sep}`)) {
    return `~/${normalizedTarget
      .slice(normalizedHome.length + 1)
      .split(path.sep)
      .join('/')}`
  }
  return normalizedTarget
}

function resolveAgentTargets(homeDir: string): ResolvedAgentPaths[] {
  return [
    {
      id: 'universal-agents',
      label: 'Agent Skills (~/.agents)',
      detectPaths: [path.join(homeDir, '.agents')],
      skillFileAbs: path.join(homeDir, '.agents', 'skills', YGGIT_DIAGNOSTIC_MCP_SERVER_KEY, 'SKILL.md'),
      mcpConfigAbs: null,
      mcpFormat: 'none',
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      detectPaths: [path.join(homeDir, '.claude'), path.join(homeDir, '.claude.json')],
      skillFileAbs: path.join(homeDir, '.claude', 'skills', YGGIT_DIAGNOSTIC_MCP_SERVER_KEY, 'SKILL.md'),
      mcpConfigAbs: path.join(homeDir, '.claude.json'),
      mcpFormat: 'claude-json',
    },
    {
      id: 'cursor',
      label: 'Cursor',
      detectPaths: [path.join(homeDir, '.cursor')],
      skillFileAbs: path.join(homeDir, '.cursor', 'skills', YGGIT_DIAGNOSTIC_MCP_SERVER_KEY, 'SKILL.md'),
      mcpConfigAbs: path.join(homeDir, '.cursor', 'mcp.json'),
      mcpFormat: 'cursor-json',
    },
    {
      id: 'codex',
      label: 'Codex',
      detectPaths: [path.join(homeDir, '.codex')],
      skillFileAbs: path.join(homeDir, '.codex', 'skills', YGGIT_DIAGNOSTIC_MCP_SERVER_KEY, 'SKILL.md'),
      mcpConfigAbs: path.join(homeDir, '.codex', 'config.toml'),
      mcpFormat: 'codex-toml',
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      detectPaths: [path.join(homeDir, '.gemini', 'config'), path.join(homeDir, '.gemini', 'antigravity'), path.join(homeDir, '.gemini', 'antigravity-cli')],
      skillFileAbs: path.join(homeDir, '.gemini', 'config', 'skills', YGGIT_DIAGNOSTIC_MCP_SERVER_KEY, 'SKILL.md'),
      mcpConfigAbs: path.join(homeDir, '.gemini', 'config', 'mcp_config.json'),
      mcpFormat: 'antigravity-json',
    },
  ]
}

function atomicWriteTextFile(targetAbs: string, content: string, defaultMode: number): void {
  const dir = path.dirname(targetAbs)
  fs.mkdirSync(dir, { recursive: true })
  let mode = defaultMode
  try {
    const stat = fs.statSync(targetAbs)
    mode = stat.mode & 0o777
  } catch {
    // Target does not exist yet; use defaultMode.
  }
  const tmpPath = path.join(dir, `.${path.basename(targetAbs)}.yggit-${process.pid}-${Date.now()}.tmp`)
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode })
  fs.renameSync(tmpPath, targetAbs)
}

function inspectJsonMcpStatus(filePath: string, expectedUrl: string): { configured: boolean; matches: boolean } {
  if (!fs.existsSync(filePath)) return { configured: false, matches: false }
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim()
    if (!raw) return { configured: false, matches: false }
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, Record<string, unknown>> }
    const entry = parsed?.mcpServers?.[YGGIT_DIAGNOSTIC_MCP_SERVER_KEY]
    if (!entry || typeof entry !== 'object') return { configured: false, matches: false }
    const actualUrl = typeof entry.url === 'string' ? entry.url : typeof entry.serverUrl === 'string' ? entry.serverUrl : ''
    return { configured: true, matches: actualUrl === expectedUrl }
  } catch {
    return { configured: false, matches: false }
  }
}

function inspectCodexTomlMcpStatus(filePath: string, expectedUrl: string): { configured: boolean; matches: boolean } {
  if (!fs.existsSync(filePath)) return { configured: false, matches: false }
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    const headerMatch = /\[mcp_servers\.(?:"yggit-diagnostics"|yggit-diagnostics)\]([\s\S]*?)(?=\n\[|$)/.exec(raw)
    if (!headerMatch) return { configured: false, matches: false }
    const urlMatch = /^\s*url\s*=\s*"([^"]+)"/m.exec(headerMatch[1])
    return { configured: true, matches: urlMatch?.[1] === expectedUrl }
  } catch {
    return { configured: false, matches: false }
  }
}

function upsertJsonMcpConfig(filePath: string, format: 'claude-json' | 'cursor-json' | 'antigravity-json', endpointUrl: string): void {
  let root: Record<string, unknown> = {}
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, 'utf8').trim()
    if (raw) {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        throw new Error(`Skipped modifying ${path.basename(filePath)} because existing JSON is malformed`)
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`Skipped modifying ${path.basename(filePath)} because root JSON value is not an object`)
      }
      root = { ...(parsed as Record<string, unknown>) }
    }
  }

  const existingServers = root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers) ? { ...(root.mcpServers as Record<string, unknown>) } : {}

  existingServers[YGGIT_DIAGNOSTIC_MCP_SERVER_KEY] =
    format === 'claude-json' ? { type: 'http', url: endpointUrl } : format === 'antigravity-json' ? { serverUrl: endpointUrl } : { url: endpointUrl }

  root.mcpServers = existingServers
  atomicWriteTextFile(filePath, `${JSON.stringify(root, null, 2)}\n`, 0o600)
}

function removeJsonMcpConfig(filePath: string): void {
  if (!fs.existsSync(filePath)) return
  const raw = fs.readFileSync(filePath, 'utf8').trim()
  if (!raw) return
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  const root = { ...(parsed as Record<string, unknown>) }
  if (!root.mcpServers || typeof root.mcpServers !== 'object' || Array.isArray(root.mcpServers)) return
  const servers = { ...(root.mcpServers as Record<string, unknown>) }
  if (!(YGGIT_DIAGNOSTIC_MCP_SERVER_KEY in servers)) return
  delete servers[YGGIT_DIAGNOSTIC_MCP_SERVER_KEY]
  root.mcpServers = servers
  atomicWriteTextFile(filePath, `${JSON.stringify(root, null, 2)}\n`, 0o600)
}

function stripExistingCodexYggitSection(raw: string): string {
  const blockRegex = new RegExp(`\\n?${CODEX_BLOCK_BEGIN}[\\s\\S]*?${CODEX_BLOCK_END}\\n?`, 'g')
  let next = raw.replace(blockRegex, '\n')
  const bareTableRegex = /\n?\[mcp_servers\.(?:"yggit-diagnostics"|yggit-diagnostics)\][\s\S]*?(?=\n\[|$)/g
  next = next.replace(bareTableRegex, '')
  return next.replace(/\n{3,}/g, '\n\n').trimEnd()
}

function upsertCodexTomlMcpConfig(filePath: string, endpointUrl: string): void {
  let existing = ''
  if (fs.existsSync(filePath)) {
    existing = fs.readFileSync(filePath, 'utf8')
    if (/^\s*mcp_servers\s*=\s*\{/m.test(existing)) {
      throw new Error('Skipped modifying config.toml because mcp_servers is defined as an inline TOML table')
    }
  }
  const cleaned = stripExistingCodexYggitSection(existing)
  const managedBlock = `${CODEX_BLOCK_BEGIN}\n[mcp_servers.${YGGIT_DIAGNOSTIC_MCP_SERVER_KEY}]\nurl = "${endpointUrl}"\n${CODEX_BLOCK_END}\n`
  const nextContent = cleaned ? `${cleaned}\n\n${managedBlock}` : managedBlock
  atomicWriteTextFile(filePath, nextContent, 0o600)
}

function removeCodexTomlMcpConfig(filePath: string): void {
  if (!fs.existsSync(filePath)) return
  const existing = fs.readFileSync(filePath, 'utf8')
  const cleaned = stripExistingCodexYggitSection(existing)
  if (cleaned === existing.trimEnd()) return
  atomicWriteTextFile(filePath, cleaned ? `${cleaned}\n` : '', 0o600)
}

export function listExternalAgentDistributionStatuses(endpointUrl: string, homeDir = os.homedir()): ExternalAgentDistributionStatus[] {
  const safeUrl = normalizeAndValidateLoopbackEndpoint(endpointUrl)
  const expectedSkill = buildYggitDiagnosticsSkillMarkdown(safeUrl)

  return resolveAgentTargets(homeDir).map((target) => {
    const detected = target.detectPaths.some((p) => fs.existsSync(p))
    let skillInstalled = false
    let skillUpToDate = false
    if (fs.existsSync(target.skillFileAbs)) {
      skillInstalled = true
      try {
        skillUpToDate = fs.readFileSync(target.skillFileAbs, 'utf8') === expectedSkill
      } catch {
        skillUpToDate = false
      }
    }

    let mcpConfigured = false
    let mcpEndpointMatches = false
    if (target.mcpConfigAbs && target.mcpFormat !== 'none') {
      const mcpStatus = target.mcpFormat === 'codex-toml' ? inspectCodexTomlMcpStatus(target.mcpConfigAbs, safeUrl) : inspectJsonMcpStatus(target.mcpConfigAbs, safeUrl)
      mcpConfigured = mcpStatus.configured
      mcpEndpointMatches = mcpStatus.matches
    }

    return {
      id: target.id,
      label: target.label,
      detected,
      skillPath: toTildePath(target.skillFileAbs, homeDir),
      skillInstalled,
      skillUpToDate,
      mcpConfigPath: target.mcpConfigAbs ? toTildePath(target.mcpConfigAbs, homeDir) : null,
      mcpConfigured,
      mcpEndpointMatches,
    }
  })
}

export function distributeDiagnosticsToAgents(params: { endpointUrl: string; agentIds?: ExternalCodingAgentId[]; syncMcpConfig?: boolean; homeDir?: string }): {
  distributed: ExternalCodingAgentId[]
  warnings: string[]
  targets: ExternalAgentDistributionStatus[]
} {
  const homeDir = params.homeDir || os.homedir()
  const safeUrl = normalizeAndValidateLoopbackEndpoint(params.endpointUrl)
  const syncMcpConfig = params.syncMcpConfig !== false
  const skillMarkdown = buildYggitDiagnosticsSkillMarkdown(safeUrl)
  const allTargets = resolveAgentTargets(homeDir)

  const selectedTargets =
    params.agentIds && params.agentIds.length > 0
      ? allTargets.filter((t) => params.agentIds!.includes(t.id))
      : allTargets.filter((t) => t.id === 'universal-agents' || t.detectPaths.some((p) => fs.existsSync(p)))

  const distributed: ExternalCodingAgentId[] = []
  const warnings: string[] = []

  for (const target of selectedTargets) {
    atomicWriteTextFile(target.skillFileAbs, skillMarkdown, 0o644)
    distributed.push(target.id)

    if (syncMcpConfig && target.mcpConfigAbs && target.mcpFormat !== 'none') {
      try {
        if (target.mcpFormat === 'codex-toml') {
          upsertCodexTomlMcpConfig(target.mcpConfigAbs, safeUrl)
        } else {
          upsertJsonMcpConfig(target.mcpConfigAbs, target.mcpFormat, safeUrl)
        }
      } catch (error) {
        warnings.push(`${target.label}: ${error instanceof Error ? error.message : 'Failed to update MCP config'}`)
      }
    }
  }

  return {
    distributed,
    warnings,
    targets: listExternalAgentDistributionStatuses(safeUrl, homeDir),
  }
}

export function removeDiagnosticsFromAgents(params: { endpointUrl: string; agentIds: ExternalCodingAgentId[]; homeDir?: string }): {
  removed: ExternalCodingAgentId[]
  targets: ExternalAgentDistributionStatus[]
} {
  const homeDir = params.homeDir || os.homedir()
  const safeUrl = normalizeAndValidateLoopbackEndpoint(params.endpointUrl)
  const allTargets = resolveAgentTargets(homeDir)
  const removed: ExternalCodingAgentId[] = []

  for (const target of allTargets) {
    if (!params.agentIds.includes(target.id)) continue
    const skillDir = path.dirname(target.skillFileAbs)
    if (path.basename(skillDir) === YGGIT_DIAGNOSTIC_MCP_SERVER_KEY && fs.existsSync(skillDir)) {
      fs.rmSync(skillDir, { recursive: true, force: true })
    }
    if (target.mcpConfigAbs && target.mcpFormat !== 'none') {
      if (target.mcpFormat === 'codex-toml') {
        removeCodexTomlMcpConfig(target.mcpConfigAbs)
      } else {
        removeJsonMcpConfig(target.mcpConfigAbs)
      }
    }
    removed.push(target.id)
  }

  return {
    removed,
    targets: listExternalAgentDistributionStatuses(safeUrl, homeDir),
  }
}
