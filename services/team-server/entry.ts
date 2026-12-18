#!/usr/bin/env node
import http from 'node:http'

import { TeamAuthAndConfigStore } from './auth-store'
import { logTeamServer, resolveTeamDataDir } from './crypto-vault'
import { createTeamPgPool, normalizeEmbeddingDimension, runTeamMigrations } from './db'
import { createTeamFetchHandler } from './router'
import { TeamVectorKnowledgeStore } from './vector-store'

function parseCliFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1]
  const eq = args.find((a) => a.startsWith(`${flag}=`))
  return eq ? eq.slice(flag.length + 1) : undefined
}

async function readNodeRequestBody(req: http.IncomingMessage, maxBytes = 10 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new Error('Request payload exceeds 10 MB limit')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

export async function startHeadlessTeamServer(argv = process.argv.slice(2)): Promise<http.Server> {
  const port = Number(parseCliFlag(argv, '--port') || process.env.PORT || '9009')
  const host = parseCliFlag(argv, '--host') || process.env.HOST || '0.0.0.0'
  const databaseUrl = parseCliFlag(argv, '--database-url') || process.env.DATABASE_URL || ''
  const dataDir = parseCliFlag(argv, '--data-dir') || resolveTeamDataDir()

  if (!databaseUrl.trim()) {
    logTeamServer('error', 'Missing DATABASE_URL (or --database-url). Point to a PostgreSQL + pgvector instance.')
    process.exit(1)
  }

  process.env.YGGIT_DATA_DIR = dataDir
  const db = createTeamPgPool(databaseUrl)
  const requestedDim = normalizeEmbeddingDimension(process.env.YGGIT_EMBEDDING_DIM)
  const migration = await runTeamMigrations(db, requestedDim)

  const authStore = new TeamAuthAndConfigStore(db, dataDir)
  await authStore.initializeOnBoot()

  const vectorStore = new TeamVectorKnowledgeStore(db, migration.pgvectorAvailable)
  const handler = createTeamFetchHandler({
    db,
    authStore,
    vectorStore,
    pgvectorAvailable: migration.pgvectorAvailable,
    embeddingDim: migration.embeddingDim,
  })

  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method || 'GET').toUpperCase()
      const hostHeader = req.headers.host || `${host}:${port}`
      const fullUrl = `http://${hostHeader}${req.url || '/'}`
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(', '))
        else if (typeof v === 'string') headers.set(k, v)
      }

      const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
      const bodyBuf = hasBody ? await readNodeRequestBody(req) : undefined
      const fetchReq = new Request(fullUrl, {
        method,
        headers,
        body: bodyBuf && bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
      })

      const fetchRes = await handler(fetchReq)
      res.statusCode = fetchRes.status
      fetchRes.headers.forEach((value, key) => {
        res.setHeader(key, value)
      })
      const arrayBuf = await fetchRes.arrayBuffer()
      res.end(Buffer.from(arrayBuf))
    } catch (err) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Internal server error' }))
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve())
  })

  logTeamServer('info', `Listening on http://${host}:${port} (pgvector=${migration.pgvectorAvailable ? 'enabled' : 'fallback-fts'}, dim=${migration.embeddingDim})`)

  const shutdown = async () => {
    server.close()
    await db.close().catch(() => null)
    process.exit(0)
  }
  process.once('SIGINT', () => void shutdown())
  process.once('SIGTERM', () => void shutdown())

  return server
}

// Auto-boot when executed directly as CLI / standalone bundle
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('yggit-team-server.mjs')) {
  void startHeadlessTeamServer()
}
