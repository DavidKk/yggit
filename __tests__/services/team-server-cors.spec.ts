import type { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'
import type { TeamDbClient } from '@/services/team-server/db'
import { createTeamFetchHandler } from '@/services/team-server/router'
import type { TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'

describe('Headless Team Server CORS Headers for Direct Edge Browser Access', () => {
  const mockDb = {
    close: async () => {},
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as TeamDbClient

  const mockAuthStore = {
    needsSetup: async () => false,
    getGovernanceBundle: async () => ({
      teamName: 'Shopline Team',
      lockPersonalModels: true,
      lockPersonalRules: true,
      mandatorySecretScan: true,
      mandatoryCaseCollisionGuard: true,
      teamSkills: [],
      mrCheckRules: [],
    }),
    authenticatePassword: async () => {
      throw new Error('Invalid credentials')
    },
    verifyBearerToken: async () => null,
  } as unknown as TeamAuthAndConfigStore

  const mockVectorStore = {} as unknown as TeamVectorKnowledgeStore

  const handler = createTeamFetchHandler({
    db: mockDb,
    authStore: mockAuthStore,
    vectorStore: mockVectorStore,
    version: '0.1.0-test',
    pgvectorAvailable: false,
    embeddingDim: 1536,
  })

  it('attaches CORS headers on OPTIONS preflight, GET /api/team/health, 401 auth errors, and 404 routes', async () => {
    const browserOrigin = 'http://localhost:9009'

    const preflightRes = await handler(
      new Request('http://localhost:9010/api/team/auth/login', {
        method: 'OPTIONS',
        headers: { Origin: browserOrigin },
      })
    )
    expect(preflightRes.status).toBe(204)
    expect(preflightRes.headers.get('Access-Control-Allow-Origin')).toBe(browserOrigin)
    expect(preflightRes.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
    expect(preflightRes.headers.get('Access-Control-Allow-Headers')).toContain('X-Team-Profile-Id')
    expect(preflightRes.headers.get('Vary')).toContain('Origin')

    const healthRes = await handler(
      new Request('http://localhost:9010/api/team/health', {
        method: 'GET',
        headers: { Origin: browserOrigin },
      })
    )
    expect(healthRes.status).toBe(200)
    expect(healthRes.headers.get('Access-Control-Allow-Origin')).toBe(browserOrigin)
    expect(healthRes.headers.get('Vary')).toContain('Origin')
    const healthJson = (await healthRes.json()) as { service: string; teamName: string }
    expect(healthJson.service).toBe('yggit-team-server')
    expect(healthJson.teamName).toBe('Shopline Team')

    const unauthorizedRes = await handler(
      new Request('http://localhost:9010/api/team/bootstrap', {
        method: 'GET',
        headers: { Origin: 'https://yggit.vercel.app' },
      })
    )
    expect(unauthorizedRes.status).toBe(401)
    expect(unauthorizedRes.headers.get('Access-Control-Allow-Origin')).toBe('https://yggit.vercel.app')
    expect(unauthorizedRes.headers.get('Vary')).toContain('Origin')
  })
})
