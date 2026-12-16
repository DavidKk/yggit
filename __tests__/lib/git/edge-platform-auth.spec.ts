/** @jest-environment jsdom */
import {
  EDGE_AUTH_INDEX_STORAGE_KEY,
  listEdgePlatformCredentials,
  readEdgeAuthIndex,
  revokeEdgePlatformAuthorization,
  verifyAndSaveEdgePlatformPat,
} from '@/lib/git/edge-platform-auth'

const mockVault = new Map<string, string>()

jest.mock('@/lib/security/edge-vault', () => ({
  isWebCryptoVaultSupported: () => true,
  sealEdgeSecret: jest.fn(async (key: string, value: string) => {
    mockVault.set(key, value)
  }),
  openEdgeSecret: jest.fn(async (key: string) => mockVault.get(key) ?? null),
  deleteEdgeSecret: jest.fn(async (key: string) => {
    mockVault.delete(key)
  }),
}))

jest.mock('@/lib/git/indexeddb-handles', () => ({
  getEdgeRemoteProjects: jest.fn(async () => []),
}))

describe('edge-platform-auth: WebCrypto Vault indexing, auto-healing, and complete revocation', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockVault.clear()
    window.localStorage.clear()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('verifies PAT online, seals secret in Vault without storing token in localStorage index, and revokes cleanly', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        origin: 'https://git.inshopline.com',
        host: 'git.inshopline.com',
        username: 'david.jones',
      }),
    })) as unknown as typeof fetch

    await verifyAndSaveEdgePlatformPat({
      provider: 'gitlab',
      origin: 'git@git.inshopline.com:shopline/repo.git',
      token: 'glpat-super-secret-token',
    })

    // localStorage index MUST NOT contain raw token bytes
    const rawIndex = window.localStorage.getItem(EDGE_AUTH_INDEX_STORAGE_KEY) || ''
    expect(rawIndex).not.toContain('glpat-super-secret-token')
    expect(readEdgeAuthIndex()).toHaveLength(1)
    expect(mockVault.get('git-pat:https://git.inshopline.com')).toContain('glpat-super-secret-token')

    const listed = await listEdgePlatformCredentials()
    expect(listed).toEqual([
      expect.objectContaining({
        provider: 'gitlab',
        origin: 'https://git.inshopline.com',
        host: 'git.inshopline.com',
        username: 'david.jones',
        authMethod: 'pat',
        source: 'custom',
      }),
    ])

    await revokeEdgePlatformAuthorization('https://git.inshopline.com')
    expect(mockVault.has('git-pat:https://git.inshopline.com')).toBe(false)
    expect(readEdgeAuthIndex()).toHaveLength(0)
  })

  it('auto-discovers pre-existing Vault credentials on first open and populates non-secret index', async () => {
    mockVault.set('git-pat:https://github.com', JSON.stringify({ username: 'octocat', password: 'ghp_legacy_vault_token' }))
    expect(readEdgeAuthIndex()).toHaveLength(0)

    const listed = await listEdgePlatformCredentials()
    expect(listed).toEqual([
      expect.objectContaining({
        provider: 'github',
        origin: 'https://github.com',
        username: 'octocat',
        source: 'builtin',
      }),
    ])
    expect(readEdgeAuthIndex()).toHaveLength(1)
  })
})
