import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  bootstrapAndConnectTeamServer,
  disconnectTeamServer,
  getClientTeamBindingStatus,
  isPersonalModelMutationLocked,
  loginAndConnectTeamServer,
  pauseTeamBinding,
  resolveEffectiveManagedOAuthProviders,
  resolveUnsealedTeamBindingAuth,
  resumeTeamBinding,
} from '@/services/team/client-binding'
import { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'
import type { TeamDbClient, TeamDbQueryResult } from '@/services/team-server/db'
import { createTeamFetchHandler } from '@/services/team-server/router'
import { buildHybridMemorySearchSql, splitMarkdownIntoKnowledgeChunks, TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'

/**
 * Lightweight in-memory relational & vector mock implementing `TeamDbClient`
 * so full Team Server HTTP/MCP/RBAC/multi-tenant flows run deterministically in CI without an external Postgres daemon.
 */
function createInMemoryTeamDb(): TeamDbClient {
  const users = new Map<string, Record<string, unknown>>()
  const pats = new Map<string, Record<string, unknown>>()
  const kv = new Map<string, { payload: unknown; updated_by?: string; updated_at: string }>()
  const threads = new Map<string, Record<string, unknown>>()
  const creds = new Map<string, Record<string, unknown>>()
  const userKv = new Map<string, { user_id: string; config_key: string; payload: unknown; version: number; updated_at: string }>()
  const memories: Array<Record<string, unknown>> = []
  const activities = new Map<string, Record<string, unknown>>()
  const groups = new Map<string, Record<string, unknown>>()
  const userGroups = new Map<string, { user_id: string; group_id: string; created_at: string }>()

  return {
    async close() {},
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<TeamDbQueryResult<T>> {
      const norm = sql.replace(/\s+/g, ' ').trim()

      if (norm.startsWith('SELECT COUNT(*)::text AS count FROM team_users')) {
        return { rows: [{ count: String(users.size) } as unknown as T], rowCount: 1 }
      }

      if (norm.startsWith('SELECT payload FROM team_kv_configs WHERE config_key =')) {
        const key = norm.includes("'vault_key_check'") ? 'vault_key_check' : norm.includes("'embedding_dim'") ? 'embedding_dim' : String(params[0])
        const hit = kv.get(key)
        return { rows: hit ? ([{ payload: hit.payload, updated_at: hit.updated_at }] as unknown as T[]) : [], rowCount: hit ? 1 : 0 }
      }

      if (norm.startsWith('SELECT payload, updated_at FROM team_kv_configs WHERE config_key =')) {
        const hit = kv.get(String(params[0]))
        return { rows: hit ? ([{ payload: hit.payload, updated_at: hit.updated_at }] as unknown as T[]) : [], rowCount: hit ? 1 : 0 }
      }

      if (norm.startsWith('INSERT INTO team_kv_configs')) {
        const key = norm.includes("'vault_key_check'") ? 'vault_key_check' : norm.includes("'embedding_dim'") ? 'embedding_dim' : String(params[0])
        const rawJson = norm.includes("'vault_key_check'") || norm.includes("'embedding_dim'") ? String(params[0]) : String(params[1])
        if (norm.includes('DO NOTHING') && kv.has(key)) {
          return { rows: [], rowCount: 0 }
        }
        kv.set(key, { payload: JSON.parse(rawJson), updated_by: String(params[2] || ''), updated_at: new Date().toISOString() })
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('INSERT INTO team_users')) {
        const [id, username, displayName, passwordHash, role, permsJson, source] = params
        for (const u of users.values()) {
          if (u.username === username) throw new Error('Duplicate username')
        }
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

      if (norm.startsWith('UPDATE team_users SET')) {
        const [id, displayName, role, permsJson, disabled, passwordHash] = params
        const existing = users.get(String(id))
        if (!existing) return { rows: [], rowCount: 0 }
        const updated = {
          ...existing,
          display_name: String(displayName),
          role: String(role),
          permissions: JSON.parse(String(permsJson)),
          disabled: Boolean(disabled),
          password_hash: passwordHash ? String(passwordHash) : null,
          updated_at: new Date().toISOString(),
        }
        users.set(String(id), updated)
        return { rows: [updated as unknown as T], rowCount: 1 }
      }

      if (norm.startsWith('SELECT * FROM team_users WHERE username =')) {
        const hit = [...users.values()].find((u) => u.username === params[0])
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }

      if (norm.startsWith('SELECT * FROM team_users ORDER BY')) {
        return { rows: [...users.values()] as unknown as T[], rowCount: users.size }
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
          rows: [
            {
              ...user,
              pat_id: pat.id,
              pat_scopes: pat.scopes,
              pat_expires_at: pat.expires_at,
            } as unknown as T,
          ],
          rowCount: 1,
        }
      }

      if (norm.startsWith('UPDATE personal_access_tokens SET last_used_at')) {
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('INSERT INTO user_agent_threads')) {
        const [uid, pKey, tid, title, msgs] = params
        threads.set(`${uid}::${pKey}::${tid}`, {
          user_id: String(uid),
          project_key: String(pKey),
          thread_id: String(tid),
          title: String(title),
          messages: JSON.parse(String(msgs)),
          updated_at: new Date().toISOString(),
        })
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('SELECT project_key, thread_id, title, messages, updated_at FROM user_agent_threads')) {
        const [uid, pKey] = params
        const matched = [...threads.values()].filter((t) => t.user_id === uid && t.project_key === pKey)
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }

      if (norm.startsWith('INSERT INTO user_platform_credentials')) {
        const [uid, origin, provider, username, authMethod, sealedJson] = params
        creds.set(`${uid}::${origin}`, {
          user_id: String(uid),
          origin: String(origin),
          provider: String(provider),
          username: String(username),
          auth_method: String(authMethod),
          sealed_secret: JSON.parse(String(sealedJson)),
          updated_at: new Date().toISOString(),
        })
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('SELECT origin, provider, username, auth_method')) {
        const [uid] = params
        const matched = [...creds.values()].filter((c) => c.user_id === uid)
        return { rows: matched as unknown as T[], rowCount: matched.length }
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

      if (norm.startsWith('INSERT INTO team_episodic_memories')) {
        const [id, repoIdentity, kind, title, summary, touchedPaths, authorUserId] = params
        memories.push({
          id,
          repo_identity: repoIdentity,
          kind,
          title,
          summary,
          touched_paths: touchedPaths,
          author_user_id: authorUserId,
          created_at: new Date().toISOString(),
        })
        return { rows: [], rowCount: 1 }
      }

      if (norm.includes('FROM team_episodic_memories m')) {
        const repoIdentity = String(params[0])
        const matched = memories.filter((m) => m.repo_identity === repoIdentity).map((m) => ({ ...m, score: 0.85 }))
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }

      if (norm.startsWith('INSERT INTO team_branch_activities')) {
        const [repoIdentity, userId, username, branch, machineLabel, touchedPaths] = params
        const key = `${repoIdentity}::${userId}::${branch}::${machineLabel}`
        activities.set(key, {
          repo_identity: repoIdentity,
          user_id: userId,
          username,
          branch,
          machine_label: machineLabel,
          touched_paths: touchedPaths,
          updated_at: new Date().toISOString(),
        })
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('SELECT * FROM team_branch_activities')) {
        const repoIdentity = String(params[0])
        const matched = [...activities.values()].filter((a) => a.repo_identity === repoIdentity)
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }

      if (norm.startsWith('INSERT INTO team_groups')) {
        const [id, name, description] = params
        for (const g of groups.values()) {
          if (g.name === name) throw new Error('Duplicate group name')
        }
        const row = {
          id: String(id),
          name: String(name),
          description: String(description || ''),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
        groups.set(row.id, row)
        return { rows: [row as unknown as T], rowCount: 1 }
      }

      if (norm.startsWith('SELECT * FROM team_groups WHERE id =')) {
        const hit = groups.get(String(params[0]))
        return { rows: hit ? [hit as unknown as T] : [], rowCount: hit ? 1 : 0 }
      }

      if (norm.startsWith('SELECT * FROM team_groups ORDER BY')) {
        return { rows: [...groups.values()] as unknown as T[], rowCount: groups.size }
      }

      if (norm.startsWith('UPDATE team_groups SET')) {
        const [id, name, description] = params
        const existing = groups.get(String(id))
        if (!existing) return { rows: [], rowCount: 0 }
        const updated = {
          ...existing,
          name: String(name),
          description: String(description || ''),
          updated_at: new Date().toISOString(),
        }
        groups.set(String(id), updated)
        return { rows: [updated as unknown as T], rowCount: 1 }
      }

      if (norm.startsWith('DELETE FROM team_groups WHERE id =')) {
        const existed = groups.delete(String(params[0]))
        return { rows: [], rowCount: existed ? 1 : 0 }
      }

      if (norm.startsWith('INSERT INTO team_user_groups')) {
        const uid = String(params[0])
        const gid = String(params[1])
        userGroups.set(`${uid}::${gid}`, { user_id: uid, group_id: gid, created_at: new Date().toISOString() })
        return { rows: [], rowCount: 1 }
      }

      if (norm.startsWith('SELECT user_id, group_id FROM team_user_groups')) {
        return { rows: [...userGroups.values()] as unknown as T[], rowCount: userGroups.size }
      }

      if (norm.startsWith('SELECT user_id FROM team_user_groups WHERE group_id =')) {
        const gid = String(params[0])
        const matched = [...userGroups.values()].filter((r) => r.group_id === gid).map((r) => ({ user_id: r.user_id }))
        return { rows: matched as unknown as T[], rowCount: matched.length }
      }

      if (norm.startsWith('DELETE FROM team_user_groups WHERE group_id =')) {
        const gid = String(params[0])
        let count = 0
        for (const [k, v] of userGroups.entries()) {
          if (v.group_id === gid) {
            userGroups.delete(k)
            count += 1
          }
        }
        return { rows: [], rowCount: count }
      }

      if (norm.startsWith('DELETE FROM team_user_groups WHERE user_id =')) {
        const uid = String(params[0])
        let count = 0
        for (const [k, v] of userGroups.entries()) {
          if (v.user_id === uid) {
            userGroups.delete(k)
            count += 1
          }
        }
        return { rows: [], rowCount: count }
      }

      return { rows: [], rowCount: 0 }
    },
  }
}

describe('Team Edition M1: Headless Server, Day-0 Setup Token, RBAC, user_id Isolation, pgvector Hybrid SQL & Client Bridge', () => {
  let tmpDir: string
  let serverDir: string
  let clientAdminDir: string
  let clientDevDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-team-m1-'))
    serverDir = path.join(tmpDir, 'server')
    clientAdminDir = path.join(tmpDir, 'client-admin')
    clientDevDir = path.join(tmpDir, 'client-dev')
    process.env.YGGIT_DATA_DIR = serverDir
  })

  afterEach(() => {
    delete process.env.YGGIT_DATA_DIR
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('completes Day-0 anti-hijack Setup Token bootstrap, enforces /admin RBAC, syncs Team OAuth & locks non-admin models, and isolates per-user data', async () => {
    const db = createInMemoryTeamDb()
    const authStore = new TeamAuthAndConfigStore(db, serverDir)
    const boot = await authStore.initializeOnBoot()
    expect(boot.needsSetup).toBe(true)
    expect(boot.generatedSetupToken).toMatch(/^yggit_setup_/)

    const vectorStore = new TeamVectorKnowledgeStore(db, false)
    const handler = createTeamFetchHandler({ db, authStore, vectorStore, pgvectorAvailable: false })
    const mockFetch: typeof fetch = async (input, init) => handler(new Request(String(input), init))

    // 1. Health endpoint reports needsSetup=true
    const healthRes = await mockFetch('http://team.internal:9009/api/team/health')
    const healthJson = (await healthRes.json()) as { needsSetup: boolean; service: string }
    expect(healthJson).toMatchObject({ service: 'yggit-team-server', needsSetup: true })

    // 2. Opportunistic attacker without Setup Token is rejected
    await expect(
      bootstrapAndConnectTeamServer(
        {
          serverOrigin: 'http://team.internal:9009',
          setupToken: 'yggit_setup_wrong_token',
          username: 'hacker',
          password: 'password123',
          dataDir: clientAdminDir,
        },
        mockFetch
      )
    ).rejects.toThrow(/Invalid Day-0 Setup Token/)

    // 3. Legitimate Admin bootstraps with the one-time Setup Token and binds Client
    const adminBinding = await bootstrapAndConnectTeamServer(
      {
        serverOrigin: 'http://team.internal:9009',
        setupToken: boot.generatedSetupToken!,
        username: 'david',
        displayName: 'David Admin',
        password: 'supersecretpassword',
        dataDir: clientAdminDir,
      },
      mockFetch
    )
    expect(adminBinding.connected).toBe(true)
    expect(adminBinding.user?.role).toBe('admin')
    expect(isPersonalModelMutationLocked(clientAdminDir)).toBe(false)

    // Replay of the used Setup Token is permanently blocked
    await expect(
      bootstrapAndConnectTeamServer(
        {
          serverOrigin: 'http://team.internal:9009',
          setupToken: boot.generatedSetupToken!,
          username: 'david2',
          password: 'supersecretpassword',
          dataDir: clientDevDir,
        },
        mockFetch
      )
    ).rejects.toThrow()

    // 4. Admin configures Team LLM Gateway (secret sealed, never returned) + Team GitLab OAuth Client ID + Developer account "alice"
    const adminLogin = await authStore.authenticatePassword('david', 'supersecretpassword')
    const adminHeaders = { Authorization: `Bearer ${adminLogin.rawToken}`, 'Content-Type': 'application/json' }

    const addModelRes = await mockFetch('http://team.internal:9009/api/admin/models', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Team Claude Sonnet',
        model: 'claude-sonnet-4-5',
        baseUrl: 'https://llm.company.internal/v1',
        purpose: 'chat',
        apiKey: 'sk-team-secret-99999',
        isDefault: true,
      }),
    })
    const addModelJson = (await addModelRes.json()) as { ok: boolean; data: { models: Array<{ hasApiKey: boolean; apiKey?: string }> } }
    expect(addModelJson.ok).toBe(true)
    expect(addModelJson.data.models[0]?.hasApiKey).toBe(true)
    expect(JSON.stringify(addModelJson)).not.toContain('sk-team-secret-99999')

    await mockFetch('http://team.internal:9009/api/admin/oauth-providers', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        provider: 'gitlab',
        origin: 'https://git.inshopline.com',
        displayName: 'Company GitLab',
        clientId: 'gl_team_client_id_12345',
        oauthFlow: 'auto',
      }),
    })

    await mockFetch('http://team.internal:9009/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'alice',
        displayName: 'Alice Dev',
        password: 'alicepassword123',
        role: 'developer',
      }),
    })

    await mockFetch('http://team.internal:9009/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'bob',
        displayName: 'Bob Dev',
        password: 'bobpassword123',
        role: 'developer',
      }),
    })

    // 5. Alice connects her Client -> inherits Team OAuth Client ID and has personal model editing locked
    const aliceBinding = await loginAndConnectTeamServer(
      {
        serverOrigin: 'http://team.internal:9009',
        username: 'alice',
        password: 'alicepassword123',
        dataDir: clientDevDir,
      },
      mockFetch
    )
    expect(aliceBinding.connected).toBe(true)
    expect(aliceBinding.user?.role).toBe('developer')
    expect(isPersonalModelMutationLocked(clientDevDir)).toBe(true)

    const effectiveOAuth = resolveEffectiveManagedOAuthProviders(clientDevDir)
    const teamGitlab = effectiveOAuth.find((p) => p.origin === 'https://git.inshopline.com')
    expect(teamGitlab).toMatchObject({
      source: 'team',
      provider: 'gitlab',
      clientId: 'gl_team_client_id_12345',
    })

    // 6. Verify Alice gets 403 Forbidden on /api/admin/* AND her threads/credentials are invisible to Bob
    const aliceAuth = await authStore.authenticatePassword('alice', 'alicepassword123')
    const bobAuth = await authStore.authenticatePassword('bob', 'bobpassword123')
    const aliceHeaders = { Authorization: `Bearer ${aliceAuth.rawToken}`, 'Content-Type': 'application/json' }
    const bobHeaders = { Authorization: `Bearer ${bobAuth.rawToken}`, 'Content-Type': 'application/json' }

    const forbiddenRes = await mockFetch('http://team.internal:9009/api/admin/models', { method: 'GET', headers: aliceHeaders })
    expect(forbiddenRes.status).toBe(403)

    await mockFetch('http://team.internal:9009/api/team/threads', {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ projectKey: 'shop-web', threadId: 't1', title: 'Alice private review', messages: [{ role: 'user', content: 'hi' }] }),
    })
    await mockFetch('http://team.internal:9009/api/team/credentials', {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ origin: 'https://git.inshopline.com', provider: 'gitlab', username: 'alice', token: 'glpat-alice-private-token' }),
    })

    const bobThreadsRes = await mockFetch('http://team.internal:9009/api/team/threads?projectKey=shop-web', { headers: bobHeaders })
    const bobThreadsJson = (await bobThreadsRes.json()) as { data: { threads: unknown[] } }
    expect(bobThreadsJson.data.threads).toHaveLength(0)

    const bobCredsRes = await mockFetch('http://team.internal:9009/api/team/credentials', { headers: bobHeaders })
    const bobCredsJson = (await bobCredsRes.json()) as { data: { credentials: unknown[] } }
    expect(bobCredsJson.data.credentials).toHaveLength(0)

    // 7. Remote Team Brain MCP (/api/mcp) cross-machine branch overlap & redacted conflict memory
    const unauthMcp = await mockFetch('http://team.internal:9009/api/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(unauthMcp.status).toBe(401)

    await mockFetch('http://team.internal:9009/api/mcp', {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'act-1',
        method: 'tools/call',
        params: {
          name: 'yggit_report_team_branch_activity',
          arguments: {
            repoIdentity: 'git.inshopline.com/team/shop-web',
            branch: 'feat/alice-checkout',
            machineLabel: 'alice-mbp',
            touchedPaths: ['src/checkout/pricing.ts', 'src/checkout/cart.ts'],
          },
        },
      }),
    })

    const bobOverlapRes = await mockFetch('http://team.internal:9009/api/mcp', {
      method: 'POST',
      headers: bobHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'act-2',
        method: 'tools/call',
        params: {
          name: 'yggit_get_team_branch_activity',
          arguments: {
            repoIdentity: 'git.inshopline.com/team/shop-web',
            myPaths: ['src/checkout/pricing.ts', 'src/unrelated.ts'],
          },
        },
      }),
    })
    const bobOverlapBody = await bobOverlapRes.json()
    const parsedOverlap = JSON.parse(bobOverlapBody.result.content[0].text) as {
      peerActivities: Array<{ username: string; overlappingPaths: string[] }>
    }
    expect(parsedOverlap.peerActivities).toHaveLength(1)
    expect(parsedOverlap.peerActivities[0]).toMatchObject({
      username: 'alice',
      overlappingPaths: ['src/checkout/pricing.ts'],
    })

    // Pause (switch to Personal Mode) preserves sealed token while unlocking client completely, and resume restores Team Mode in 1 click
    const pausedStatus = pauseTeamBinding(clientDevDir)
    expect(pausedStatus.connected).toBe(false)
    expect(pausedStatus.paused).toBe(true)
    expect(pausedStatus.savedUser?.username).toBe('alice')
    expect(isPersonalModelMutationLocked(clientDevDir)).toBe(false)
    expect(resolveUnsealedTeamBindingAuth(clientDevDir)).toBeNull()
    expect(resolveEffectiveManagedOAuthProviders(clientDevDir).some((p) => p.clientId === 'gl-team-app-client-id')).toBe(false)

    const resumedStatus = await resumeTeamBinding(clientDevDir, mockFetch)
    expect(resumedStatus.connected).toBe(true)
    expect(resumedStatus.paused).toBe(false)
    expect(resumedStatus.user?.username).toBe('alice')
    expect(isPersonalModelMutationLocked(clientDevDir)).toBe(true)
    expect(getClientTeamBindingStatus(clientDevDir).connected).toBe(true)

    // Disconnect restores personal unlocked state immediately
    disconnectTeamServer(clientDevDir)
    expect(isPersonalModelMutationLocked(clientDevDir)).toBe(false)
  })

  it('builds valid pgvector HNSW + FTS Reciprocal Rank Fusion SQL and chunks Markdown architecture specs cleanly', () => {
    const hybridSql = buildHybridMemorySearchSql({ hasVector: true })
    expect(hybridSql).toContain('embedding <=> $2::vector')
    expect(hybridSql).toContain('ts_rank_cd(fts, plainto_tsquery')
    expect(hybridSql).toContain('1.0 / (60 + v.r_vec)')

    const chunks = splitMarkdownIntoKnowledgeChunks('# Release SOP\nKeep public fields.\n## Conflict Rule\nCarry source intent on target latest structure.')
    expect(chunks).toEqual([
      { heading: 'Release SOP', content: 'Keep public fields.' },
      { heading: 'Conflict Rule', content: 'Carry source intent on target latest structure.' },
    ])
  })

  it('supports Team Member Grouping CRUD (/api/admin/groups) and bidirectional member groupIds assignment', async () => {
    const db = createInMemoryTeamDb()
    const authStore = new TeamAuthAndConfigStore(db, serverDir)
    const boot = await authStore.initializeOnBoot()
    const vectorStore = new TeamVectorKnowledgeStore(db, false)
    const handler = createTeamFetchHandler({ db, authStore, vectorStore, pgvectorAvailable: false })
    const mockFetch: typeof fetch = async (input, init) => handler(new Request(String(input), init))

    const adminBind = await bootstrapAndConnectTeamServer(
      {
        serverOrigin: 'http://team.internal:9009',
        setupToken: boot.generatedSetupToken!,
        username: 'alice',
        displayName: 'Alice Admin',
        password: 'AdminPassword123!',
        dataDir: clientAdminDir,
      },
      mockFetch
    )
    const adminLogin = await authStore.authenticatePassword('alice', 'AdminPassword123!')
    const adminHeaders = { Authorization: `Bearer ${adminLogin.rawToken}`, 'Content-Type': 'application/json' }

    // 1. Create a group with Alice pre-assigned
    const createGroupRes = await mockFetch('http://team.internal:9009/api/admin/groups', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'Frontend Core',
        description: 'Theme & Storefront squad',
        memberIds: [adminBind.user!.id],
      }),
    })
    expect(createGroupRes.status).toBe(200)
    const createdGroup = ((await createGroupRes.json()) as { data: { group: { id: string; name: string; memberCount: number; memberIds: string[] } } }).data.group
    expect(createdGroup).toMatchObject({
      name: 'Frontend Core',
      memberCount: 1,
      memberIds: [adminBind.user!.id],
    })

    // 2. Create a second group and assign a newly created member via groupIds on /api/admin/users
    const infraRes = await mockFetch('http://team.internal:9009/api/admin/groups', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Platform Infra', description: 'CI/CD & Kubernetes' }),
    })
    const infraGroup = ((await infraRes.json()) as { data: { group: { id: string } } }).data.group

    const createBobRes = await mockFetch('http://team.internal:9009/api/admin/users', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        username: 'bob',
        displayName: 'Bob Dev',
        password: 'BobPassword123!',
        role: 'developer',
        groupIds: [createdGroup.id, infraGroup.id],
      }),
    })
    expect(createBobRes.status).toBe(200)
    const bobUser = ((await createBobRes.json()) as { data: { user: { id: string; groupIds: string[] } } }).data.user
    expect(bobUser.groupIds).toEqual([createdGroup.id, infraGroup.id])

    // 3. List groups reflects updated memberCount
    const listGroupsRes = await mockFetch('http://team.internal:9009/api/admin/groups', { headers: adminHeaders })
    const listedGroups = ((await listGroupsRes.json()) as { data: { groups: Array<{ id: string; memberCount: number }> } }).data.groups
    expect(listedGroups.find((g) => g.id === createdGroup.id)?.memberCount).toBe(2)
    expect(listedGroups.find((g) => g.id === infraGroup.id)?.memberCount).toBe(1)

    // 4. Non-admin receives 403 on /api/admin/groups
    const bobLogin = await authStore.authenticatePassword('bob', 'BobPassword123!')
    const forbiddenRes = await mockFetch('http://team.internal:9009/api/admin/groups', {
      headers: { Authorization: `Bearer ${bobLogin.rawToken}` },
    })
    expect(forbiddenRes.status).toBe(403)

    // 5. Delete group removes grouping tag without deleting Bob's user account
    const delRes = await mockFetch(`http://team.internal:9009/api/admin/groups?id=${encodeURIComponent(infraGroup.id)}`, {
      method: 'DELETE',
      headers: adminHeaders,
    })
    expect(delRes.status).toBe(200)

    const usersAfterRes = await mockFetch('http://team.internal:9009/api/admin/users', { headers: adminHeaders })
    const usersAfter = ((await usersAfterRes.json()) as { data: { users: Array<{ id: string; groupIds: string[] }> } }).data.users
    expect(usersAfter.find((u) => u.id === bobUser.id)?.groupIds).toEqual([createdGroup.id])

    // 6. Team Skills CRUD (/api/admin/skills) & group-scoped bootstrap/MCP distribution
    const upsertSkillsRes = await mockFetch('http://team.internal:9009/api/admin/skills', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        skills: [
          { id: 'tsk_all', name: 'Global Hygiene', description: 'For everyone', content: '# Global', enabled: true },
          { id: 'tsk_fe', name: 'Frontend Release', description: 'FE only', content: '# FE', enabled: true, groupIds: [createdGroup.id] },
          { id: 'tsk_infra', name: 'Infra Only', description: 'Hidden from FE', content: '# Infra', enabled: true, groupIds: ['grp_other'] },
        ],
      }),
    })
    expect(upsertSkillsRes.status).toBe(200)

    const bobGovRes = await mockFetch('http://team.internal:9009/api/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobLogin.rawToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'gov-1', method: 'tools/call', params: { name: 'yggit_get_team_governance', arguments: {} } }),
    })
    const bobGovBody = await bobGovRes.json()
    const bobGov = JSON.parse(bobGovBody.result.content[0].text) as { governance: { teamSkills: Array<{ id: string }> } }
    expect(bobGov.governance.teamSkills.map((s) => s.id)).toEqual(['tsk_all', 'tsk_fe'])
  })
})
