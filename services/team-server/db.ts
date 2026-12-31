import { Pool, type PoolConfig } from 'pg'

import { logTeamServer } from './crypto-vault'

export interface TeamDbQueryResult<T = Record<string, unknown>> {
  rows: T[]
  rowCount: number | null
}

export interface TeamDbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<TeamDbQueryResult<T>>
  close(): Promise<void>
}

export function normalizeEmbeddingDimension(raw?: number | string | null): number {
  const n = typeof raw === 'number' ? raw : Number(raw || process.env.YGGIT_EMBEDDING_DIM || 1536)
  if (!Number.isInteger(n) || n < 64 || n > 4096) return 1536
  return n
}

export function createTeamPgPool(databaseUrl: string, extra?: Omit<PoolConfig, 'connectionString'>): TeamDbClient {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...extra,
  })
  // Prevent unhandled EventEmitter errors when PostgreSQL terminates idle connections (e.g., 57P01 / restarts).
  pool.on('error', (err) => {
    logTeamServer('warn', `Idle PostgreSQL client error: ${err instanceof Error ? err.message : String(err)}`)
  })
  return {
    async query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<TeamDbQueryResult<T>> {
      const res = await pool.query(sql, params)
      return {
        rows: res.rows as T[],
        rowCount: res.rowCount,
      }
    },
    async close(): Promise<void> {
      await pool.end()
    },
  }
}

export interface TeamMigrationReport {
  pgvectorAvailable: boolean
  embeddingDim: number
}

/**
 * Runs idempotent schema migrations for Team Server (relational multi-tenant tables + pgvector HNSW tables).
 */
export async function runTeamMigrations(db: TeamDbClient, requestedDim?: number): Promise<TeamMigrationReport> {
  const dim = normalizeEmbeddingDimension(requestedDim)
  let pgvectorAvailable = true

  await db.query('SELECT pg_advisory_lock(8842109)').catch(() => null)
  try {
    try {
      await db.query('CREATE EXTENSION IF NOT EXISTS vector')
    } catch (err) {
      pgvectorAvailable = false
      logTeamServer(
        'warn',
        `pgvector extension unavailable on target PostgreSQL instance; falling back to full-text & path-overlap retrieval: ${err instanceof Error ? err.message : String(err)}`
      )
    }

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT,
        role TEXT NOT NULL DEFAULT 'developer',
        permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
        disabled BOOLEAN NOT NULL DEFAULT FALSE,
        source TEXT NOT NULL DEFAULT 'builtin',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_user_groups (
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        group_id TEXT NOT NULL REFERENCES team_groups(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, group_id)
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_user_groups_group ON team_user_groups (group_id)')

    await db.query(`
      CREATE TABLE IF NOT EXISTS personal_access_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_sha256 TEXT NOT NULL UNIQUE,
        scopes JSONB NOT NULL DEFAULT '["client:bind","mcp:read","mcp:specialist"]'::jsonb,
        last_used_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_totp_factors (
        user_id TEXT PRIMARY KEY REFERENCES team_users(id) ON DELETE CASCADE,
        sealed_secret JSONB NOT NULL,
        recovery_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        verified_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_webauthn_credentials (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        credential_id TEXT NOT NULL UNIQUE,
        public_key_b64 TEXT NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        rp_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        device_type TEXT NOT NULL DEFAULT 'multiDevice',
        backed_up BOOLEAN NOT NULL DEFAULT FALSE,
        transports JSONB NOT NULL DEFAULT '[]'::jsonb,
        last_used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_user_webauthn_user ON user_webauthn_credentials (user_id)')

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_agent_threads (
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        project_key TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        messages JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, project_key, thread_id)
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_platform_credentials (
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        origin TEXT NOT NULL,
        provider TEXT NOT NULL,
        username TEXT NOT NULL,
        auth_method TEXT NOT NULL,
        sealed_secret JSONB NOT NULL,
        expires_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, origin)
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_kv_configs (
        config_key TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_by TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_kv_configs (
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        config_key TEXT NOT NULL,
        payload JSONB NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, config_key)
      )
    `)

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_branch_activities (
        repo_identity TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES team_users(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        branch TEXT NOT NULL,
        machine_label TEXT NOT NULL DEFAULT 'workstation',
        touched_paths TEXT[] NOT NULL DEFAULT '{}',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (repo_identity, user_id, branch, machine_label)
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_branch_activities_repo ON team_branch_activities (repo_identity, updated_at DESC)')

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_workspace_catalogs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        group_ids TEXT[] NOT NULL DEFAULT '{}',
        repos JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    const vecColSql = pgvectorAvailable ? `embedding vector(${dim}),` : 'embedding_json JSONB,'

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_episodic_memories (
        id TEXT PRIMARY KEY,
        repo_identity TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        touched_paths TEXT[] NOT NULL DEFAULT '{}',
        author_user_id TEXT,
        fts tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(summary, ''))) STORED,
        ${vecColSql}
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_memories_repo ON team_episodic_memories (repo_identity)')
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_memories_fts ON team_episodic_memories USING GIN (fts)')

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_mr_knowledge (
        id TEXT PRIMARY KEY,
        repo_identity TEXT NOT NULL,
        mr_number INTEGER NOT NULL,
        source_branch TEXT NOT NULL,
        target_branch TEXT NOT NULL,
        title TEXT NOT NULL,
        digest TEXT NOT NULL,
        touched_paths TEXT[] NOT NULL DEFAULT '{}',
        web_url TEXT,
        fts tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(digest, ''))) STORED,
        ${vecColSql}
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (repo_identity, mr_number)
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_mr_fts ON team_mr_knowledge USING GIN (fts)')

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_knowledge_chunks (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        repo_scope TEXT NOT NULL DEFAULT '*',
        heading TEXT NOT NULL,
        content TEXT NOT NULL,
        fts tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(heading, '') || ' ' || coalesce(content, ''))) STORED,
        ${vecColSql}
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_chunks_fts ON team_knowledge_chunks USING GIN (fts)')

    await db.query(`
      CREATE TABLE IF NOT EXISTS team_pulse_snapshots (
        repo_key TEXT PRIMARY KEY,
        repo_name TEXT NOT NULL,
        remote_url TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT 'gitlab',
        default_branch TEXT NOT NULL DEFAULT 'main',
        head_hash TEXT NOT NULL DEFAULT '',
        error_count INTEGER NOT NULL DEFAULT 0,
        warn_count INTEGER NOT NULL DEFAULT 0,
        active_branch_count INTEGER NOT NULL DEFAULT 0,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by TEXT NOT NULL DEFAULT ''
      )
    `)
    await db.query('CREATE INDEX IF NOT EXISTS idx_team_pulse_snapshots_scanned ON team_pulse_snapshots (scanned_at DESC)')

    if (pgvectorAvailable) {
      await ensureVectorDimension(db, dim)
    }
  } finally {
    await db.query('SELECT pg_advisory_unlock(8842109)').catch(() => null)
  }

  return { pgvectorAvailable, embeddingDim: dim }
}

/**
 * Dynamically aligns vector(<dim>) columns and HNSW cosine indexes if the configured embedding dimension changes.
 */
export async function ensureVectorDimension(db: TeamDbClient, nextDimRaw: number): Promise<void> {
  const nextDim = normalizeEmbeddingDimension(nextDimRaw)
  const existing = await db.query<{ payload: { dim?: number } }>(`SELECT payload FROM team_kv_configs WHERE config_key = 'embedding_dim'`)
  const currentDim = existing.rows[0]?.payload?.dim

  const tables = [
    { table: 'team_episodic_memories', index: 'idx_team_memories_vec' },
    { table: 'team_mr_knowledge', index: 'idx_team_mr_vec' },
    { table: 'team_knowledge_chunks', index: 'idx_team_chunks_vec' },
  ]

  if (currentDim && currentDim !== nextDim) {
    for (const item of tables) {
      await db.query(`DROP INDEX IF EXISTS ${item.index}`)
      await db.query(`UPDATE ${item.table} SET embedding = NULL`)
      await db.query(`ALTER TABLE ${item.table} ALTER COLUMN embedding TYPE vector(${nextDim})`)
    }
  }

  for (const item of tables) {
    await db.query(`CREATE INDEX IF NOT EXISTS ${item.index} ON ${item.table} USING hnsw (embedding vector_cosine_ops)`)
  }

  await db.query(
    `INSERT INTO team_kv_configs (config_key, payload, updated_at)
     VALUES ('embedding_dim', $1::jsonb, NOW())
     ON CONFLICT (config_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [JSON.stringify({ dim: nextDim })]
  )
}
