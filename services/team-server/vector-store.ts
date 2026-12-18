import crypto from 'node:crypto'

import type { TeamBranchActivityItem, TeamEpisodicMemoryItem, TeamKnowledgeChunkItem, TeamMemoryKind, TeamMrKnowledgeItem } from '@/lib/team/types'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'

import type { TeamDbClient } from './db'

function toPgVectorLiteral(embedding?: number[] | null): string | null {
  if (!Array.isArray(embedding) || embedding.length === 0) return null
  const safe = embedding.map((v) => (Number.isFinite(v) ? Number(v) : 0))
  return `[${safe.join(',')}]`
}

export function splitMarkdownIntoKnowledgeChunks(markdown: string, maxChars = 1400): Array<{ heading: string; content: string }> {
  const lines = markdown.split(/\r?\n/)
  const chunks: Array<{ heading: string; content: string }> = []
  let currentHeading = 'Overview'
  let buffer: string[] = []

  const flush = () => {
    const text = buffer.join('\n').trim()
    if (!text) return
    for (let offset = 0; offset < text.length; offset += maxChars) {
      chunks.push({
        heading: currentHeading,
        content: text.slice(offset, offset + maxChars),
      })
    }
    buffer = []
  }

  for (const line of lines) {
    const headingMatch = /^#{1,3}\s+(.+)$/.exec(line.trim())
    if (headingMatch) {
      flush()
      currentHeading = headingMatch[1]!.trim().slice(0, 140)
    } else {
      buffer.push(line)
    }
  }
  flush()
  return chunks
}

/**
 * Builds the single-SQL Hybrid Reciprocal Rank Fusion (RRF) query combining pgvector HNSW cosine distance
 * with PostgreSQL full-text `ts_rank_cd` and `touched_paths` overlap boost.
 */
export function buildHybridMemorySearchSql(params: { hasVector: boolean }): string {
  if (params.hasVector) {
    return `
      WITH vec_ranked AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY embedding <=> $2::vector ASC) AS r_vec
        FROM team_episodic_memories
        WHERE repo_identity = $1 AND embedding IS NOT NULL
        ORDER BY embedding <=> $2::vector ASC
        LIMIT 20
      ),
      fts_ranked AS (
        SELECT id,
               ROW_NUMBER() OVER (
                 ORDER BY (
                   ts_rank_cd(fts, plainto_tsquery('simple', $3))
                   + CASE WHEN cardinality($4::text[]) > 0 AND touched_paths && $4::text[] THEN 0.5 ELSE 0 END
                 ) DESC, created_at DESC
               ) AS r_fts
        FROM team_episodic_memories
        WHERE repo_identity = $1
          AND (
            ($3 <> '' AND fts @@ plainto_tsquery('simple', $3))
            OR (cardinality($4::text[]) > 0 AND touched_paths && $4::text[])
          )
        LIMIT 20
      ),
      fused AS (
        SELECT COALESCE(v.id, f.id) AS id,
               (COALESCE(1.0 / (60 + v.r_vec), 0) + COALESCE(1.0 / (60 + f.r_fts), 0)) AS score
        FROM vec_ranked v
        FULL OUTER JOIN fts_ranked f ON v.id = f.id
      )
      SELECT m.id, m.repo_identity, m.kind, m.title, m.summary, m.touched_paths, m.author_user_id, m.created_at, fused.score
      FROM fused
      JOIN team_episodic_memories m ON m.id = fused.id
      ORDER BY fused.score DESC, m.created_at DESC
      LIMIT $5
    `
  }

  return `
    SELECT m.id, m.repo_identity, m.kind, m.title, m.summary, m.touched_paths, m.author_user_id, m.created_at,
           (
             CASE WHEN $2 <> '' THEN ts_rank_cd(m.fts, plainto_tsquery('simple', $2)) ELSE 0 END
             + CASE WHEN cardinality($3::text[]) > 0 AND m.touched_paths && $3::text[] THEN 0.5 ELSE 0 END
           ) AS score
    FROM team_episodic_memories m
    WHERE m.repo_identity = $1
      AND (
        $2 = ''
        OR m.fts @@ plainto_tsquery('simple', $2)
        OR (cardinality($3::text[]) > 0 AND m.touched_paths && $3::text[])
      )
    ORDER BY score DESC, m.created_at DESC
    LIMIT $4
  `
}

export class TeamVectorKnowledgeStore {
  constructor(
    private readonly db: TeamDbClient,
    private pgvectorAvailable = true
  ) {}

  setPgvectorAvailable(available: boolean): void {
    this.pgvectorAvailable = available
  }

  async recordEpisodicMemory(params: {
    repoIdentity: string
    kind: TeamMemoryKind
    title: string
    summary: string
    touchedPaths?: string[]
    authorUserId?: string
    embedding?: number[] | null
  }): Promise<TeamEpisodicMemoryItem> {
    const id = `mem_${crypto.randomBytes(7).toString('hex')}`
    const safeTitle = redactSensitiveContentForAi(params.title.trim()).slice(0, 200)
    const safeSummary = redactSensitiveContentForAi(params.summary.trim()).slice(0, 4000)
    const touchedPaths = (params.touchedPaths || [])
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 50)
    const vecLiteral = this.pgvectorAvailable ? toPgVectorLiteral(params.embedding) : null

    if (this.pgvectorAvailable) {
      await this.db.query(
        `INSERT INTO team_episodic_memories (id, repo_identity, kind, title, summary, touched_paths, author_user_id, embedding, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8::vector, NOW())`,
        [id, params.repoIdentity.trim(), params.kind, safeTitle, safeSummary, touchedPaths, params.authorUserId || null, vecLiteral]
      )
    } else {
      await this.db.query(
        `INSERT INTO team_episodic_memories (id, repo_identity, kind, title, summary, touched_paths, author_user_id, embedding_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8::jsonb, NOW())`,
        [id, params.repoIdentity.trim(), params.kind, safeTitle, safeSummary, touchedPaths, params.authorUserId || null, JSON.stringify(params.embedding || null)]
      )
    }

    return {
      id,
      repoIdentity: params.repoIdentity.trim(),
      kind: params.kind,
      title: safeTitle,
      summary: safeSummary,
      touchedPaths,
      authorUserId: params.authorUserId || null,
      createdAt: new Date().toISOString(),
    }
  }

  async searchEpisodicMemories(params: {
    repoIdentity: string
    queryText?: string
    touchedPaths?: string[]
    queryEmbedding?: number[] | null
    limit?: number
  }): Promise<TeamEpisodicMemoryItem[]> {
    const limit = Math.min(20, Math.max(1, params.limit ?? 5))
    const queryText = (params.queryText || '').trim()
    const paths = (params.touchedPaths || []).filter(Boolean)
    const vecLiteral = this.pgvectorAvailable ? toPgVectorLiteral(params.queryEmbedding) : null

    const sql = buildHybridMemorySearchSql({ hasVector: Boolean(vecLiteral) })
    const queryArgs = vecLiteral ? [params.repoIdentity.trim(), vecLiteral, queryText, paths, limit] : [params.repoIdentity.trim(), queryText, paths, limit]
    const res = await this.db.query(sql, queryArgs)

    return res.rows.map((r) => ({
      id: String(r.id),
      repoIdentity: String(r.repo_identity),
      kind: (r.kind as TeamMemoryKind) || 'conflict_resolution',
      title: String(r.title),
      summary: String(r.summary),
      touchedPaths: Array.isArray(r.touched_paths) ? (r.touched_paths as string[]) : [],
      authorUserId: r.author_user_id ? String(r.author_user_id) : null,
      score: typeof r.score === 'number' ? Number(r.score) : Number(r.score || 0),
      createdAt: new Date(String(r.created_at || Date.now())).toISOString(),
    }))
  }

  async upsertMrKnowledge(params: {
    repoIdentity: string
    mrNumber: number
    sourceBranch: string
    targetBranch: string
    title: string
    digest: string
    touchedPaths?: string[]
    webUrl?: string
    embedding?: number[] | null
  }): Promise<TeamMrKnowledgeItem> {
    const id = `mrk_${crypto.createHash('sha256').update(`${params.repoIdentity}:${params.mrNumber}`).digest('hex').slice(0, 16)}`
    const safeTitle = redactSensitiveContentForAi(params.title.trim()).slice(0, 200)
    const safeDigest = redactSensitiveContentForAi(params.digest.trim()).slice(0, 4000)
    const paths = (params.touchedPaths || []).filter(Boolean).slice(0, 60)
    const vecLiteral = this.pgvectorAvailable ? toPgVectorLiteral(params.embedding) : null

    if (this.pgvectorAvailable) {
      await this.db.query(
        `INSERT INTO team_mr_knowledge (id, repo_identity, mr_number, source_branch, target_branch, title, digest, touched_paths, web_url, embedding, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10::vector, NOW())
         ON CONFLICT (repo_identity, mr_number)
         DO UPDATE SET title = EXCLUDED.title, digest = EXCLUDED.digest, touched_paths = EXCLUDED.touched_paths, web_url = EXCLUDED.web_url, embedding = EXCLUDED.embedding, updated_at = NOW()`,
        [id, params.repoIdentity.trim(), params.mrNumber, params.sourceBranch, params.targetBranch, safeTitle, safeDigest, paths, params.webUrl || null, vecLiteral]
      )
    } else {
      await this.db.query(
        `INSERT INTO team_mr_knowledge (id, repo_identity, mr_number, source_branch, target_branch, title, digest, touched_paths, web_url, embedding_json, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10::jsonb, NOW())
         ON CONFLICT (repo_identity, mr_number)
         DO UPDATE SET title = EXCLUDED.title, digest = EXCLUDED.digest, touched_paths = EXCLUDED.touched_paths, web_url = EXCLUDED.web_url, updated_at = NOW()`,
        [
          id,
          params.repoIdentity.trim(),
          params.mrNumber,
          params.sourceBranch,
          params.targetBranch,
          safeTitle,
          safeDigest,
          paths,
          params.webUrl || null,
          JSON.stringify(params.embedding || null),
        ]
      )
    }

    return {
      id,
      repoIdentity: params.repoIdentity.trim(),
      mrNumber: params.mrNumber,
      sourceBranch: params.sourceBranch,
      targetBranch: params.targetBranch,
      title: safeTitle,
      digest: safeDigest,
      touchedPaths: paths,
      webUrl: params.webUrl || null,
      updatedAt: new Date().toISOString(),
    }
  }

  async searchMrKnowledge(params: { repoIdentity: string; queryText?: string; queryEmbedding?: number[] | null; limit?: number }): Promise<TeamMrKnowledgeItem[]> {
    const limit = Math.min(20, Math.max(1, params.limit ?? 5))
    const vecLiteral = this.pgvectorAvailable ? toPgVectorLiteral(params.queryEmbedding) : null
    const q = (params.queryText || '').trim()

    const res = vecLiteral
      ? await this.db.query(
          `SELECT *, (1 - (embedding <=> $2::vector)) AS score
           FROM team_mr_knowledge
           WHERE repo_identity = $1 AND embedding IS NOT NULL
           ORDER BY embedding <=> $2::vector ASC
           LIMIT $3`,
          [params.repoIdentity.trim(), vecLiteral, limit]
        )
      : await this.db.query(
          `SELECT *, CASE WHEN $2 <> '' THEN ts_rank_cd(fts, plainto_tsquery('simple', $2)) ELSE 0 END AS score
           FROM team_mr_knowledge
           WHERE repo_identity = $1 AND ($2 = '' OR fts @@ plainto_tsquery('simple', $2))
           ORDER BY score DESC, updated_at DESC
           LIMIT $3`,
          [params.repoIdentity.trim(), q, limit]
        )

    return res.rows.map((r) => ({
      id: String(r.id),
      repoIdentity: String(r.repo_identity),
      mrNumber: Number(r.mr_number),
      sourceBranch: String(r.source_branch),
      targetBranch: String(r.target_branch),
      title: String(r.title),
      digest: String(r.digest),
      touchedPaths: Array.isArray(r.touched_paths) ? (r.touched_paths as string[]) : [],
      webUrl: r.web_url ? String(r.web_url) : null,
      score: Number(r.score || 0),
      updatedAt: new Date(String(r.updated_at || Date.now())).toISOString(),
    }))
  }

  async replaceKnowledgeDocumentChunks(params: {
    docId: string
    repoScope?: string
    chunks: Array<{ heading: string; content: string; embedding?: number[] | null }>
  }): Promise<number> {
    const docId = params.docId.trim()
    const repoScope = params.repoScope?.trim() || '*'
    await this.db.query('DELETE FROM team_knowledge_chunks WHERE doc_id = $1', [docId])

    for (let idx = 0; idx < params.chunks.length; idx++) {
      const c = params.chunks[idx]!
      const id = `${docId}::${idx}`
      const vecLiteral = this.pgvectorAvailable ? toPgVectorLiteral(c.embedding) : null
      if (this.pgvectorAvailable) {
        await this.db.query(
          `INSERT INTO team_knowledge_chunks (id, doc_id, repo_scope, heading, content, embedding, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::vector, NOW())`,
          [id, docId, repoScope, c.heading, redactSensitiveContentForAi(c.content), vecLiteral]
        )
      } else {
        await this.db.query(
          `INSERT INTO team_knowledge_chunks (id, doc_id, repo_scope, heading, content, embedding_json, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())`,
          [id, docId, repoScope, c.heading, redactSensitiveContentForAi(c.content), JSON.stringify(c.embedding || null)]
        )
      }
    }
    return params.chunks.length
  }

  async searchKnowledgeChunks(params: { repoIdentity?: string; queryText?: string; queryEmbedding?: number[] | null; limit?: number }): Promise<TeamKnowledgeChunkItem[]> {
    const limit = Math.min(15, Math.max(1, params.limit ?? 5))
    const repoScope = params.repoIdentity?.trim() || '*'
    const q = (params.queryText || '').trim()
    const vecLiteral = this.pgvectorAvailable ? toPgVectorLiteral(params.queryEmbedding) : null

    const res = vecLiteral
      ? await this.db.query(
          `SELECT *, (1 - (embedding <=> $2::vector)) AS score
           FROM team_knowledge_chunks
           WHERE (repo_scope = '*' OR repo_scope = $1) AND embedding IS NOT NULL
           ORDER BY embedding <=> $2::vector ASC
           LIMIT $3`,
          [repoScope, vecLiteral, limit]
        )
      : await this.db.query(
          `SELECT *, CASE WHEN $2 <> '' THEN ts_rank_cd(fts, plainto_tsquery('simple', $2)) ELSE 0 END AS score
           FROM team_knowledge_chunks
           WHERE (repo_scope = '*' OR repo_scope = $1) AND ($2 = '' OR fts @@ plainto_tsquery('simple', $2))
           ORDER BY score DESC, updated_at DESC
           LIMIT $3`,
          [repoScope, q, limit]
        )

    return res.rows.map((r) => ({
      id: String(r.id),
      docId: String(r.doc_id),
      repoScope: String(r.repo_scope),
      heading: String(r.heading),
      content: String(r.content),
      score: Number(r.score || 0),
      updatedAt: new Date(String(r.updated_at || Date.now())).toISOString(),
    }))
  }

  async listKnowledgeChunksByDocIds(docIds: string[], limit = 20): Promise<TeamKnowledgeChunkItem[]> {
    const cleanIds = [...new Set(docIds.map((id) => id.trim()).filter(Boolean))].slice(0, 16)
    if (cleanIds.length === 0) return []
    const clampedLimit = Math.min(40, Math.max(1, limit))
    const res = await this.db.query(
      `SELECT id, doc_id, repo_scope, heading, content, updated_at
       FROM team_knowledge_chunks
       WHERE doc_id = ANY($1::text[])
       ORDER BY doc_id ASC, id ASC
       LIMIT $2`,
      [cleanIds, clampedLimit]
    )
    return res.rows.map((r) => ({
      id: String(r.id),
      docId: String(r.doc_id),
      repoScope: String(r.repo_scope),
      heading: String(r.heading),
      content: String(r.content),
      score: 1,
      updatedAt: new Date(String(r.updated_at || Date.now())).toISOString(),
    }))
  }

  // --- Cross-Machine / Cross-Teammate Branch Activity Heartbeats ---

  async reportBranchActivity(params: { repoIdentity: string; userId: string; username: string; branch: string; machineLabel?: string; touchedPaths: string[] }): Promise<void> {
    await this.db.query(
      `INSERT INTO team_branch_activities (repo_identity, user_id, username, branch, machine_label, touched_paths, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::text[], NOW())
       ON CONFLICT (repo_identity, user_id, branch, machine_label)
       DO UPDATE SET username = EXCLUDED.username, touched_paths = EXCLUDED.touched_paths, updated_at = NOW()`,
      [params.repoIdentity.trim(), params.userId, params.username, params.branch.trim(), params.machineLabel?.trim() || 'workstation', params.touchedPaths.slice(0, 100)]
    )
  }

  async listRecentBranchActivities(repoIdentity: string, maxAgeHours = 72): Promise<TeamBranchActivityItem[]> {
    const res = await this.db.query(
      `SELECT * FROM team_branch_activities
       WHERE repo_identity = $1 AND updated_at >= NOW() - ($2::text || ' hours')::interval
       ORDER BY updated_at DESC
       LIMIT 50`,
      [repoIdentity.trim(), String(Math.max(1, maxAgeHours))]
    )
    return res.rows.map((r) => ({
      repoIdentity: String(r.repo_identity),
      userId: String(r.user_id),
      username: String(r.username),
      branch: String(r.branch),
      machineLabel: String(r.machine_label),
      touchedPaths: Array.isArray(r.touched_paths) ? (r.touched_paths as string[]) : [],
      updatedAt: new Date(String(r.updated_at || Date.now())).toISOString(),
    }))
  }
}
