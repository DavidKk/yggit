import { fetchModelsCatalogForMode } from '@/lib/agent/models-catalog'

describe('fetchModelsCatalogForMode', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('probes the upstream endpoint directly in Edge mode without calling /api/git/agent/models', async () => {
    const called: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      called.push({ url, init })
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'gpt-4o-mini', name: 'GPT-4o mini' }] }),
      } as Response
    }) as typeof fetch

    const res = await fetchModelsCatalogForMode('edge', {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-edge-test',
      provider: 'openai',
    })

    expect(res.ok).toBe(true)
    expect(res.models).toEqual([{ id: 'gpt-4o-mini', name: 'GPT-4o mini' }])
    expect(called).toHaveLength(1)
    expect(called[0]?.url).toBe('https://api.openai.com/v1/models')
    expect(called[0]?.init?.credentials).toBe('omit')
    expect(called[0]?.init?.referrerPolicy).toBe('no-referrer')
    expect(called[0]?.url).not.toContain('/api/')
  })

  it('delegates to /api/git/agent/models in Local mode', async () => {
    const called: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      called.push({ url, init })
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, models: [{ id: 'qwen3:8b', name: 'qwen3:8b' }] }),
      } as Response
    }) as typeof fetch

    const res = await fetchModelsCatalogForMode('local', {
      baseUrl: 'http://localhost:11434/v1',
      provider: 'ollama',
      profileId: 'local-profile',
    })

    expect(res.ok).toBe(true)
    expect(res.models).toEqual([{ id: 'qwen3:8b', name: 'qwen3:8b' }])
    expect(called).toHaveLength(1)
    expect(called[0]?.url).toBe('/api/git/agent/models')
  })

  it('preserves API error.message when Local /api/git/agent/models returns a 400 envelope', async () => {
    globalThis.fetch = jest.fn(async () => {
      return {
        ok: false,
        status: 400,
        json: async () => ({
          ok: false,
          error: { code: 'BAD_REQUEST', message: 'Access to private or reserved IP address is blocked' },
        }),
      } as Response
    }) as typeof fetch

    const res = await fetchModelsCatalogForMode('local', {
      baseUrl: 'http://127.0.0.1:3425/v1',
      provider: 'openai',
    })

    expect(res.ok).toBe(false)
    expect(res.models).toEqual([])
    expect(res.message).toBe('Access to private or reserved IP address is blocked')
  })
})
