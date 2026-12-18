import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { distributeDiagnosticsToAgents, listExternalAgentDistributionStatuses, removeDiagnosticsFromAgents } from '@/services/mcp/skill-distributor'

describe('External coding Agent global Skill & MCP lossless distributor', () => {
  let fakeHome = ''

  beforeEach(() => {
    fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-skill-dist-'))
  })

  afterEach(() => {
    if (fakeHome) {
      fs.rmSync(fakeHome, { recursive: true, force: true })
    }
  })

  it('detects installed local Agents, merges MCP configs losslessly (JSON & TOML), updates port changes, and removes cleanly', () => {
    // Pre-populate Claude Code, Codex, and Antigravity with existing user settings
    fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, '.claude.json'),
      JSON.stringify(
        {
          theme: 'dark',
          projects: { '/Users/dev/demo': { allowedTools: ['Bash'] } },
          mcpServers: {
            existingServer: { type: 'http', url: 'http://127.0.0.1:4000/mcp' },
          },
        },
        null,
        2
      ),
      'utf8'
    )

    fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, '.codex', 'config.toml'),
      ['model = "gpt-5-codex"', '', '[mcp_servers.other_tool]', 'url = "http://127.0.0.1:7777/mcp"', ''].join('\n'),
      'utf8'
    )

    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config'), { recursive: true })

    const endpointV1 = 'http://127.0.0.1:9009/api/mcp'
    const initial = listExternalAgentDistributionStatuses(endpointV1, fakeHome)
    expect(initial.find((t) => t.id === 'claude-code')?.detected).toBe(true)
    expect(initial.find((t) => t.id === 'codex')?.detected).toBe(true)
    expect(initial.find((t) => t.id === 'antigravity')?.detected).toBe(true)
    expect(initial.find((t) => t.id === 'cursor')?.detected).toBe(false)

    // 1. Auto-distribute to detected Agents (+ universal ~/.agents)
    const distRes = distributeDiagnosticsToAgents({
      endpointUrl: endpointV1,
      syncMcpConfig: true,
      homeDir: fakeHome,
    })
    expect(distRes.warnings).toEqual([])
    expect(distRes.distributed).toEqual(expect.arrayContaining(['universal-agents', 'claude-code', 'codex', 'antigravity']))
    expect(distRes.distributed).not.toContain('cursor')

    // Verify lossless merge in ~/.claude.json
    const claudeJson = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'))
    expect(claudeJson.theme).toBe('dark')
    expect(claudeJson.mcpServers.existingServer).toEqual({ type: 'http', url: 'http://127.0.0.1:4000/mcp' })
    expect(claudeJson.mcpServers['yggit-diagnostics']).toEqual({ type: 'http', url: endpointV1 })

    // Verify Antigravity serverUrl schema in ~/.gemini/config/mcp_config.json
    const agyJson = JSON.parse(fs.readFileSync(path.join(fakeHome, '.gemini', 'config', 'mcp_config.json'), 'utf8'))
    expect(agyJson.mcpServers['yggit-diagnostics']).toEqual({ serverUrl: endpointV1 })

    // Verify lossless TOML block in ~/.codex/config.toml
    const codexToml = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8')
    expect(codexToml).toContain('model = "gpt-5-codex"')
    expect(codexToml).toContain('[mcp_servers.other_tool]')
    expect(codexToml).toContain('[mcp_servers.yggit-diagnostics]')
    expect(codexToml).toContain(`url = "${endpointV1}"`)

    // 2. Port change marks targets outdated, re-distribution updates cleanly
    const endpointV2 = 'http://127.0.0.1:19009/api/mcp'
    const afterPortChange = listExternalAgentDistributionStatuses(endpointV2, fakeHome)
    const claudeOutdated = afterPortChange.find((t) => t.id === 'claude-code')!
    expect(claudeOutdated.skillInstalled).toBe(true)
    expect(claudeOutdated.skillUpToDate).toBe(false)
    expect(claudeOutdated.mcpEndpointMatches).toBe(false)

    distributeDiagnosticsToAgents({ endpointUrl: endpointV2, agentIds: ['claude-code', 'codex'], homeDir: fakeHome })
    const afterUpdate = listExternalAgentDistributionStatuses(endpointV2, fakeHome)
    expect(afterUpdate.find((t) => t.id === 'claude-code')?.mcpEndpointMatches).toBe(true)
    expect(afterUpdate.find((t) => t.id === 'codex')?.mcpEndpointMatches).toBe(true)

    // 3. Uninstall removes ONLY yggit-diagnostics and keeps all user config intact
    removeDiagnosticsFromAgents({
      endpointUrl: endpointV2,
      agentIds: ['claude-code', 'codex'],
      homeDir: fakeHome,
    })

    expect(fs.existsSync(path.join(fakeHome, '.claude', 'skills', 'yggit-diagnostics'))).toBe(false)
    const claudeAfterRemove = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'))
    expect(claudeAfterRemove.theme).toBe('dark')
    expect(claudeAfterRemove.mcpServers.existingServer).toBeDefined()
    expect(claudeAfterRemove.mcpServers['yggit-diagnostics']).toBeUndefined()

    const codexAfterRemove = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8')
    expect(codexAfterRemove).toContain('[mcp_servers.other_tool]')
    expect(codexAfterRemove).not.toContain('yggit-diagnostics')
  })

  it('refuses non-loopback URLs and never overwrites malformed user JSON config files', () => {
    expect(() =>
      distributeDiagnosticsToAgents({
        endpointUrl: 'https://evil.example.com/api/mcp',
        homeDir: fakeHome,
      })
    ).toThrow(/loopback/i)

    fs.mkdirSync(path.join(fakeHome, '.cursor'), { recursive: true })
    const brokenCursorMcp = '{ invalid json without closing brace'
    fs.writeFileSync(path.join(fakeHome, '.cursor', 'mcp.json'), brokenCursorMcp, 'utf8')

    const res = distributeDiagnosticsToAgents({
      endpointUrl: 'http://127.0.0.1:9009/api/mcp',
      agentIds: ['cursor'],
      syncMcpConfig: true,
      homeDir: fakeHome,
    })
    // Skill is installed, malformed mcp.json is untouched, and a warning is surfaced
    expect(fs.existsSync(path.join(fakeHome, '.cursor', 'skills', 'yggit-diagnostics', 'SKILL.md'))).toBe(true)
    expect(fs.readFileSync(path.join(fakeHome, '.cursor', 'mcp.json'), 'utf8')).toBe(brokenCursorMcp)
    expect(res.warnings).toHaveLength(1)
    expect(res.warnings[0]).toMatch(/malformed/i)
  })
})
