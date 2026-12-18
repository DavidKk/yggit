import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createCustomSystemPrompt, listSystemPrompts } from '@/lib/agent/system-prompts'
import { DEFAULT_CONTEXT_MENU_CONFIG, loadContextMenuConfig, saveContextMenuConfig } from '@/lib/git/context-menu-config'
import { deleteMcpServer, listMcpServers, saveMcpServer } from '@/lib/mcp/storage'
import { listSkills, saveSkill } from '@/lib/skills/storage'
import { readScopedBranchSpotlight, writeScopedBranchSpotlight } from '@/lib/team/general-prefs'
import {
  computeTeamScopeHash,
  hydrateTeamUserConfigs,
  readScopedUserConfig,
  resetScopedUserConfigForTesting,
  setActiveWorkspaceScope,
  writeScopedUserConfig,
} from '@/lib/team/scoped-user-config'
import { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'
import type { TeamDbClient, TeamDbQueryResult } from '@/services/team-server/db'
import { createTeamFetchHandler } from '@/services/team-server/router'
import { KEEP_EXISTING_SECRET_SENTINEL } from '@/services/team-server/user-configs'
import { TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'

function createUserConfigMemoryDb(): TeamDbClient {
  const users = new Map<string, Record<string, unknown>>()
  const pats = new Map<string, Record<string, unknown>>()
  const kv = new Map<string, { payload: unknown; updated_by?: string; updated_at: string }>()
  const userKv = new Map<string, { user_id: string; config_key: string; payload: unknown; version: number; updated_at: string }>()
  const groups = new Map<string, Record<string, unknown>>()

  return {
    async close() {},
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<TeamDbQueryResult<T>> {
      const norm = sql.replace(/\s+/g, ' ').trim()

      if (norm.startsWith('SELECT COUNT(*)::text AS count FROM team_users')) {
        return { rows: [{ count: String(users.size) } as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('SELECT payload FROM team_kv_configs WHERE config_key =')) {
        const key = norm.includes("'vault_key_check'") ? 'vault_key_check' : String(params[0])
        const hit = kv.get(key)
        return { rows: hit ? ([{ payload: hit.payload, updated_at: hit.updated_at }] as unknown as T[]) : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('SELECT payload, updated_at FROM team_kv_configs WHERE config_key =')) {
        const hit = kv.get(String(params[0]))
        return { rows: hit ? ([{ payload: hit.payload, updated_at: hit.updated_at }] as unknown as T[]) : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('INSERT INTO team_kv_configs')) {
        const key = norm.includes("'vault_key_check'") ? 'vault_key_check' : String(params[0])
        const rawJson = norm.includes("'vault_key_check'") ? String(params[0]) : String(params[1])
        if (norm.includes('DO NOTHING') && kv.has(key)) return { rows: [], rowCount: 0 }
        kv.set(key, { payload: JSON.parse(rawJson), updated_by: String(params[2] || ''), updated_at: new Date().toISOString() })
        return { rows: [], rowCount: 1 }
      }
      if (norm.startsWith('INSERT INTO team_users')) {
        const [id, username, displayName, passwordHash, role, permsJson, source] = params
        const row = {
          id: String(id),
          username: String(username),
          display_name: String(displayName),
          password_hash: passwordHash ? String(passwordHash) : null,
          role: String(role),
          permissions: JSON.parse(String(permsJson)),
          disabled: false,
          source: String(source),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        users.set(row.id, row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('SELECT * FROM team_users WHERE id =')) {
        const hit = users.get(String(params[0]))
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('SELECT * FROM team_users WHERE username =')) {
        const hit = [...users.values()].find((u) => u.username === params[0])
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }
      if (norm.startsWith('UPDATE team_users SET password_hash = $2')) {
        const [id, nextHash] = params
        const existing = users.get(String(id))
        if (!existing) return { rows: [], rowCount: 0 }
        const updated = { ...existing, password_hash: String(nextHash), updated_at: new Date().toISOString() }
        users.set(String(id), updated)
        return { rows: [updated as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('INSERT INTO personal_access_tokens')) {
        const [id, userId, name, prefix, hash, scopesJson, expiresAt] = params
        const row = {
          id: String(id),
          user_id: String(userId),
          name: String(name),
          token_prefix: String(prefix),
          token_sha256: String(hash),
          scopes: JSON.parse(String(scopesJson)),
          expires_at: expiresAt || null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        }
        pats.set(row.id, row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }
      if (norm.includes('FROM personal_access_tokens p JOIN team_users u')) {
        const hash = String(params[0])
        const pat = [...pats.values()].find((p) => p.token_sha256 === hash)
        if (!pat) return { rows: [], rowCount: 0 }
        const user = users.get(String(pat.user_id))
        if (!user) return { rows: [], rowCount: 0 }
        return {
          rows: [{ ...user, pat_id: pat.id, pat_scopes: pat.scopes, pat_expires_at: pat.expires_at } as unknown as T],
          rowCount: 1,
        }
      }
      if (norm.startsWith('SELECT * FROM personal_access_tokens WHERE user_id = $1')) {
        const matched = [...pats.values()].filter((p) => p.user_id === params[0])
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }
      if (norm.startsWith('SELECT * FROM personal_access_tokens WHERE id = $1 AND user_id = $2')) {
        const hit = pats.get(String(params[0]))
        return { rows: hit && hit.user_id === params[1] ? [hit as unknown as T] : [], rowCount: hit && hit.user_id === params[1] ? 1 : 0 }
      }
      if (norm.startsWith('UPDATE personal_access_tokens SET name =')) {
        const [id, userId, nextName, scopesJson, expiresAt] = params
        const existing = pats.get(String(id))
        if (!existing || existing.user_id !== userId) return { rows: [], rowCount: 0 }
        const updated = {
          ...existing,
          name: String(nextName),
          scopes: JSON.parse(String(scopesJson)),
          expires_at: expiresAt ?? null,
        }
        pats.set(String(id), updated)
        return { rows: [updated as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('DELETE FROM personal_access_tokens WHERE id = $1 AND user_id = $2')) {
        const hit = pats.get(String(params[0]))
        if (!hit || hit.user_id !== params[1]) return { rows: [], rowCount: 0 }
        pats.delete(String(params[0]))
        return { rows: [], rowCount: 1 }
      }
      if (norm.startsWith('SELECT g.id, g.name')) {
        return { rows: [] as T[], rowCount: groups.size ? 0 : 0 }
      }
      if (norm.startsWith('SELECT config_key, payload, version, updated_at FROM user_kv_configs')) {
        const uid = String(params[0])
        if (norm.includes('config_key = $2')) {
          const hit = userKv.get(`${uid}::${String(params[1])}`)
          return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
        }
        const keyFilter = Array.isArray(params[1]) ? new Set(params[1].map(String)) : null
        const matched = [...userKv.values()].filter((row) => row.user_id === uid && (!keyFilter || keyFilter.has(row.config_key)))
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }
      if (norm.startsWith('INSERT INTO user_kv_configs')) {
        const [uid, cfgKey, rawJson] = params
        const compound = `${uid}::${cfgKey}`
        const existing = userKv.get(compound)
        const nextRow = {
          user_id: String(uid),
          config_key: String(cfgKey),
          payload: JSON.parse(String(rawJson)),
          version: existing ? existing.version + 1 : 1,
          updated_at: new Date().toISOString(),
        }
        userKv.set(compound, nextRow)
        return { rows: [nextRow as unknown as T], rowCount: 1 }
      }
      if (norm.startsWith('DELETE FROM user_kv_configs')) {
        const [uid, cfgKey] = params
        const deleted = userKv.delete(`${uid}::${cfgKey}`)
        return { rows: [], rowCount: deleted ? 1 : 0 }
      }
      return { rows: [], rowCount: 0 }
    },
  }
}

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear() {
      data.clear()
    },
    getItem(key: string) {
      return data.get(key) ?? null
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null
    },
    removeItem(key: string) {
      data.delete(key)
    },
    setItem(key: string, value: string) {
      data.set(key, String(value))
    },
  }
}

describe('Team Server per-user config sync & Personal-vs-Team isolation', () => {
  let prevDataDir: string | undefined
  let tmpDir: string

  beforeEach(() => {
    prevDataDir = process.env.YGGIT_DATA_DIR
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-user-cfg-test-'))
    process.env.YGGIT_DATA_DIR = tmpDir
    resetScopedUserConfigForTesting()
  })

  afterEach(() => {
    resetScopedUserConfigForTesting()
    fs.rmSync(tmpDir, { recursive: true, force: true })
    if (prevDataDir === undefined) delete process.env.YGGIT_DATA_DIR
    else process.env.YGGIT_DATA_DIR = prevDataDir
  })

  it('persists per-user configs in Team Server with strict user isolation, AES sealing, and version conflict guards', async () => {
    const db = createUserConfigMemoryDb()
    const authStore = new TeamAuthAndConfigStore(db, tmpDir)
    const boot = await authStore.initializeOnBoot()
    const vectorStore = new TeamVectorKnowledgeStore(db, false)
    const handler = createTeamFetchHandler({ db, authStore, vectorStore, version: 'test', pgvectorAvailable: false, embeddingDim: 1536 })

    const setupToken = boot.generatedSetupToken!
    expect(setupToken).toMatch(/^yggit_setup_/)
    const bootstrapRes = await handler(
      new Request('http://team.test/api/team/bootstrap-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupToken, username: 'alice', displayName: 'Alice', password: 'password123' }),
      })
    )
    const bootstrapJson = (await bootstrapRes.json()) as { data: { rawToken: string; user: { id: string } } }
    const aliceToken = bootstrapJson.data.rawToken

    const createBobRes = await handler(
      new Request('http://team.test/api/admin/users', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bob', displayName: 'Bob', password: 'password123', role: 'developer' }),
      })
    )
    expect(createBobRes.status).toBe(200)

    const loginBobRes = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      })
    )
    const bobToken = ((await loginBobRes.json()) as { data: { rawToken: string } }).data.rawToken

    // Reject unknown config keys
    const badKeyRes = await handler(
      new Request('http://team.test/api/team/user-configs/device_storage', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: { localOnly: true } }),
      })
    )
    expect(badKeyRes.status).toBe(400)

    // Alice stores personal_models with API key -> masked in default response, unsealed only with ?includeSecrets=1
    const putModelsRes = await handler(
      new Request('http://team.test/api/team/user-configs/personal_models', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: {
            activeId: 'p1',
            profiles: [{ id: 'p1', name: 'Alice OpenAI', config: { provider: 'openai', model: 'gpt-4o', apiKey: 'sk-alice-secret-9999' } }],
          },
        }),
      })
    )
    expect(putModelsRes.status).toBe(200)
    const putModelsBody = (await putModelsRes.json()) as { data: { entry: { version: number; payload: { profiles: Array<{ config: Record<string, unknown> }> } } } }
    expect(putModelsBody.data.entry.version).toBe(1)
    expect(putModelsBody.data.entry.payload.profiles[0].config.hasApiKey).toBe(true)
    expect(putModelsBody.data.entry.payload.profiles[0].config.apiKey).toBeUndefined()

    // Alice updates model name keeping existing secret via sentinel
    const keepUpdateRes = await handler(
      new Request('http://team.test/api/team/user-configs/personal_models', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: 1,
          payload: {
            activeId: 'p1',
            profiles: [{ id: 'p1', name: 'Alice Renamed', config: { provider: 'openai', model: 'gpt-4.1', apiKey: KEEP_EXISTING_SECRET_SENTINEL } }],
          },
        }),
      })
    )
    expect(keepUpdateRes.status).toBe(200)
    expect(((await keepUpdateRes.json()) as { data: { entry: { version: number } } }).data.entry.version).toBe(2)

    // Optimistic lock rejects stale expectedVersion
    const conflictRes = await handler(
      new Request('http://team.test/api/team/user-configs/personal_models', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion: 1, payload: { activeId: 'p1', profiles: [] } }),
      })
    )
    expect(conflictRes.status).toBe(409)

    // Server-side unseal returns intact API key after keep-sentinel update
    const secretRes = await handler(
      new Request('http://team.test/api/team/user-configs/personal_models?includeSecrets=1', {
        method: 'GET',
        headers: { Authorization: `Bearer ${aliceToken}` },
      })
    )
    const secretBody = (await secretRes.json()) as { data: { entry: { payload: { profiles: Array<{ config: Record<string, unknown> }> } } } }
    expect(secretBody.data.entry.payload.profiles[0].config.apiKey).toBe('sk-alice-secret-9999')

    // Bob sees empty configs (strict user isolation) and bootstrap carries Alice's userConfigs cleanly
    const bobGetRes = await handler(
      new Request('http://team.test/api/team/user-configs/personal_models', {
        method: 'GET',
        headers: { Authorization: `Bearer ${bobToken}` },
      })
    )
    expect(((await bobGetRes.json()) as { data: { entry: unknown } }).data.entry).toBeNull()

    const aliceBootRes = await handler(
      new Request('http://team.test/api/team/bootstrap', {
        method: 'GET',
        headers: { Authorization: `Bearer ${aliceToken}` },
      })
    )
    const aliceBootJson = (await aliceBootRes.json()) as { data: { userConfigs?: Record<string, { version: number }> } }
    expect(aliceBootJson.data.userConfigs?.personal_models?.version).toBe(2)

    // Admin updates Team Name via governance -> exposed on /api/team/health and /api/team/bootstrap
    const govSaveRes = await handler(
      new Request('http://team.test/api/admin/governance', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamName: 'Core Platform Team' }),
      })
    )
    expect(govSaveRes.status).toBe(200)
    const healthAfterName = (await (await handler(new Request('http://team.test/api/team/health'))).json()) as { teamName?: string }
    expect(healthAfterName.teamName).toBe('Core Platform Team')

    // Token management: hides internal client:bind session, supports POST (custom expiry/scopes) and PATCH (rename/expiry)
    const initialTokensRes = await handler(new Request('http://team.test/api/team/tokens', { method: 'GET', headers: { Authorization: `Bearer ${aliceToken}` } }))
    const initialTokensBody = (await initialTokensRes.json()) as { data: { tokens: Array<{ id: string }> } }
    expect(initialTokensBody.data.tokens).toHaveLength(0)

    const createPatRes = await handler(
      new Request('http://team.test/api/team/tokens', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Cursor Laptop', expiresInDays: 7, scopes: ['mcp:read'] }),
      })
    )
    expect(createPatRes.status).toBe(200)
    const createdPatJson = (await createPatRes.json()) as {
      data: { rawToken: string; summary: { id: string; name: string; expiresAt: string | null; scopes: string[] } }
    }
    expect(createdPatJson.data.rawToken).toMatch(/^yggit_pat_/)
    expect(createdPatJson.data.summary.expiresAt).not.toBeNull()
    expect(createdPatJson.data.summary.scopes).toEqual(['mcp:read'])

    const patchPatRes = await handler(
      new Request('http://team.test/api/team/tokens', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: createdPatJson.data.summary.id, name: 'Claude Desktop', expiresInDays: null, scopes: ['mcp:read', 'mcp:specialist'] }),
      })
    )
    expect(patchPatRes.status).toBe(200)
    const patchedPatJson = (await patchPatRes.json()) as { data: { summary: { name: string; expiresAt: string | null; scopes: string[] } } }
    expect(patchedPatJson.data.summary).toMatchObject({ name: 'Claude Desktop', expiresAt: null, scopes: ['mcp:read', 'mcp:specialist'] })

    // Cannot revoke the caller's active session token via DELETE
    const allTokensRes = await handler(
      new Request('http://team.test/api/team/tokens?includeClientSessions=1', { method: 'GET', headers: { Authorization: `Bearer ${aliceToken}` } })
    )
    const sessionPat = ((await allTokensRes.json()) as { data: { tokens: Array<{ id: string; scopes: string[] }> } }).data.tokens.find((t) => t.scopes.includes('client:bind'))
    expect(sessionPat).toBeDefined()
    const selfDelRes = await handler(
      new Request(`http://team.test/api/team/tokens?id=${encodeURIComponent(sessionPat!.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${aliceToken}` },
      })
    )
    expect(selfDelRes.status).toBe(400)

    // Delete works
    const delRes = await handler(
      new Request('http://team.test/api/team/user-configs/personal_models', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${aliceToken}` },
      })
    )
    expect(((await delRes.json()) as { data: { deleted: boolean } }).data.deleted).toBe(true)
  })

  it('keeps client stores (prompts, context menus, MCP, skills, general prefs) strictly isolated between Personal and Team workspaces', async () => {
    const prevWindow = (globalThis as Record<string, unknown>).window
    const mockStorage = createMemoryStorage()
    ;(globalThis as Record<string, unknown>).window = {
      localStorage: mockStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    }
    ;(globalThis as Record<string, unknown>).localStorage = mockStorage

    try {
      // 1. Standalone Personal workspace edits
      setActiveWorkspaceScope({ kind: 'personal' })
      createCustomSystemPrompt({ name: 'Personal Prompt', content: 'Personal instruction set' })
      saveContextMenuConfig({ ...DEFAULT_CONTEXT_MENU_CONFIG, quickActions: ['copy-branch'] })
      writeScopedBranchSpotlight(false)
      await saveMcpServer({
        id: 'mcp-personal',
        name: 'Personal MCP',
        transport: 'streamable-http',
        url: 'http://localhost:8111/mcp',
        auth: { type: 'none' },
        enabled: true,
        createdAt: 1,
        updatedAt: Date.now(),
      })
      await saveSkill({
        id: 'skill-personal',
        name: 'Personal Skill',
        description: 'Local only',
        content: '# Personal',
        enabled: true,
        source: { type: 'local', uri: 'personal' },
        trusted: true,
        createdAt: 1,
        updatedAt: 1,
      })

      // 2. Switch to Team Server workspace -> NONE of Personal's items appear!
      const teamScope = {
        kind: 'team' as const,
        scopeHash: computeTeamScopeHash('http://team.local:9010', 'usr_alice'),
        serverOrigin: 'http://team.local:9010',
        userId: 'usr_alice',
      }
      setActiveWorkspaceScope(teamScope)

      expect(listSystemPrompts().some((p) => p.name === 'Personal Prompt')).toBe(false)
      expect(loadContextMenuConfig().quickActions).toEqual(DEFAULT_CONTEXT_MENU_CONFIG.quickActions)
      expect(readScopedBranchSpotlight()).toBe(true)
      expect((await listMcpServers()).some((s) => s.id === 'mcp-personal')).toBe(false)
      expect((await listSkills()).some((s) => s.id === 'skill-personal')).toBe(false)

      // 3. Edit inside Team workspace (syncRemote disabled in unit test)
      createCustomSystemPrompt({ name: 'Team Only Prompt', content: 'Team guidelines' })
      saveContextMenuConfig({ ...DEFAULT_CONTEXT_MENU_CONFIG, quickActions: ['open-terminal'] })
      writeScopedBranchSpotlight(false)
      await saveMcpServer({
        id: 'mcp-team',
        name: 'Team MCP',
        transport: 'streamable-http',
        url: 'http://team.local:9010/api/mcp',
        auth: { type: 'none' },
        enabled: true,
        createdAt: 2,
        updatedAt: Date.now(),
      })
      await saveSkill({
        id: 'skill-team',
        name: 'Team Personal Skill',
        description: 'Team portable',
        content: '# Team',
        enabled: true,
        source: { type: 'local', uri: 'team' },
        trusted: true,
        createdAt: 2,
        updatedAt: 2,
      })

      expect(listSystemPrompts().some((p) => p.name === 'Team Only Prompt')).toBe(true)
      expect((await listMcpServers()).some((s) => s.id === 'mcp-team')).toBe(true)
      await deleteMcpServer('mcp-team')
      expect((await listMcpServers()).some((s) => s.id === 'mcp-team')).toBe(false)
      await saveMcpServer({
        id: 'mcp-team',
        name: 'Team MCP',
        transport: 'streamable-http',
        url: 'http://team.local:9010/api/mcp',
        auth: { type: 'none' },
        enabled: true,
        createdAt: 2,
        updatedAt: Date.now(),
      })
      expect((await listSkills()).some((s) => s.id === 'skill-team')).toBe(true)

      // 4. Switch back to Personal workspace -> Personal remains completely untouched by Team edits
      setActiveWorkspaceScope({ kind: 'personal' })
      expect(listSystemPrompts().some((p) => p.name === 'Personal Prompt')).toBe(true)
      expect(listSystemPrompts().some((p) => p.name === 'Team Only Prompt')).toBe(false)
      expect(loadContextMenuConfig().quickActions).toEqual(['copy-branch'])
      expect((await listMcpServers()).map((s) => s.id)).toEqual(['mcp-personal'])
      expect((await listSkills()).some((s) => s.id === 'skill-team')).toBe(false)

      // 5. Hydrate Team Server snapshot -> second team remains separate from first team
      const secondTeam = {
        kind: 'team' as const,
        scopeHash: computeTeamScopeHash('http://team-b.local:9010', 'usr_alice'),
        serverOrigin: 'http://team-b.local:9010',
        userId: 'usr_alice',
      }
      setActiveWorkspaceScope(secondTeam)
      expect(readScopedUserConfig('system_prompts')).toBeNull()
      hydrateTeamUserConfigs(secondTeam, {
        system_prompts: {
          configKey: 'system_prompts',
          version: 3,
          updatedAt: new Date().toISOString(),
          payload: {
            version: 1,
            customPrompts: [{ id: 'custom:team-b', name: 'Team B Prompt', description: '', content: 'Team B', kind: 'custom', targetTier: 'standard', updatedAt: 10 }],
          },
        },
      })
      expect(listSystemPrompts().some((p) => p.name === 'Team B Prompt')).toBe(true)
      expect(listSystemPrompts().some((p) => p.name === 'Team Only Prompt')).toBe(false)
      await writeScopedUserConfig('context_menus', { ...DEFAULT_CONTEXT_MENU_CONFIG, quickActions: ['stage-all'] }, { syncRemote: false })
      expect(loadContextMenuConfig().quickActions).toEqual(['stage-all'])
    } finally {
      if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window
      else (globalThis as Record<string, unknown>).window = prevWindow
      delete (globalThis as Record<string, unknown>).localStorage
    }
  })

  it('allows authenticated builtin user to change own password after verifying current password', async () => {
    const db = createUserConfigMemoryDb()
    const authStore = new TeamAuthAndConfigStore(db, tmpDir)
    const boot = await authStore.initializeOnBoot()
    const vectorStore = new TeamVectorKnowledgeStore(db, false)
    const handler = createTeamFetchHandler({ db, authStore, vectorStore, version: 'test', pgvectorAvailable: false, embeddingDim: 1536 })

    const bootstrapRes = await handler(
      new Request('http://team.test/api/team/bootstrap-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupToken: boot.generatedSetupToken!, username: 'alice', displayName: 'Alice', password: 'old-password-123' }),
      })
    )
    const aliceToken = ((await bootstrapRes.json()) as { data: { rawToken: string } }).data.rawToken

    const wrongRes = await handler(
      new Request('http://team.test/api/team/auth/change-password', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'new-password-456' }),
      })
    )
    expect(wrongRes.status).toBe(400)

    const shortRes = await handler(
      new Request('http://team.test/api/team/auth/change-password', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'old-password-123', newPassword: 'short' }),
      })
    )
    expect(shortRes.status).toBe(400)

    const okRes = await handler(
      new Request('http://team.test/api/team/auth/change-password', {
        method: 'POST',
        headers: { Authorization: `Bearer ${aliceToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'old-password-123', newPassword: 'new-password-456' }),
      })
    )
    expect(okRes.status).toBe(200)

    const oldLoginRes = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'old-password-123' }),
      })
    )
    expect(oldLoginRes.status).toBe(401)

    const newLoginRes = await handler(
      new Request('http://team.test/api/team/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'alice', password: 'new-password-456' }),
      })
    )
    expect(newLoginRes.status).toBe(200)
  })
})
