import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

describe('public/sw.js dev chunk cache protection', () => {
  function bootServiceWorker(networkResponder: (url: string) => { ok: boolean; status: number; headers: Record<string, string>; body: string }) {
    const listeners = new Map<string, (event: Record<string, unknown>) => void>()
    const stores = new Map<string, Map<string, unknown>>()

    const makeHeaders = (raw: Record<string, string>) => ({
      get(name: string) {
        const key = Object.keys(raw).find((k) => k.toLowerCase() === name.toLowerCase())
        return key ? raw[key] : null
      },
    })

    const makeResponse = (res: { ok: boolean; status: number; headers: Record<string, string>; body: string }) => ({
      ok: res.ok,
      status: res.status,
      headers: makeHeaders(res.headers),
      body: res.body,
      clone() {
        return makeResponse(res)
      },
    })

    const cachesMock = {
      async keys() {
        return Array.from(stores.keys())
      },
      async delete(key: string) {
        return stores.delete(key)
      },
      async open(key: string) {
        let store = stores.get(key)
        if (!store) {
          store = new Map()
          stores.set(key, store)
        }
        return {
          async match(req: { url: string }) {
            return store!.get(req.url)
          },
          async put(req: { url: string }, resp: unknown) {
            store!.set(req.url, resp)
          },
          async delete(req: { url: string }) {
            return store!.delete(req.url)
          },
        }
      },
    }

    const selfMock = {
      location: { origin: 'http://localhost:9009' },
      skipWaiting: jest.fn(async () => undefined),
      clients: {
        claim: jest.fn(async () => undefined),
        matchAll: jest.fn(async () => []),
      },
      addEventListener(type: string, handler: (event: Record<string, unknown>) => void) {
        listeners.set(type, handler)
      },
    }

    const swCode = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8')
    vm.runInNewContext(swCode, {
      self: selfMock,
      caches: cachesMock,
      URL,
      Set,
      Promise,
      fetch: jest.fn(async (req: { url: string }) => makeResponse(networkResponder(req.url))),
    })

    return { listeners, stores }
  }

  it('purges legacy yggit-static-v1 on activate and never caches next dev / Turbopack chunks', async () => {
    const { listeners, stores } = bootServiceWorker((url) => {
      if (url.includes('prod-immutable.js')) {
        return {
          ok: true,
          status: 200,
          headers: { 'cache-control': 'public, max-age=31536000, immutable' },
          body: 'console.log("prod")',
        }
      }
      return {
        ok: true,
        status: 200,
        headers: { 'cache-control': 'no-cache, must-revalidate' },
        body: 'console.log("dev")',
      }
    })

    stores.set('yggit-static-v1', new Map([['http://localhost:9009/_next/static/chunks/stale.js', {}]]))

    let activatePromise: Promise<unknown> | null = null
    listeners.get('activate')?.({
      waitUntil(p: Promise<unknown>) {
        activatePromise = p
      },
    })
    await activatePromise
    expect(stores.has('yggit-static-v1')).toBe(false)

    // 1. Turbopack dev chunk (._.js) is bypassed completely
    let responded: Promise<unknown> | null = null
    listeners.get('fetch')?.({
      request: { url: 'http://localhost:9009/_next/static/chunks/components_0dwoa2n._.js', method: 'GET', mode: 'cors' },
      respondWith(p: Promise<unknown>) {
        responded = p
      },
    })
    expect(responded).toBeNull()

    // 2. Non-immutable /_next/static/ chunk (no-cache in dev) is never stored in STATIC_CACHE
    listeners.get('fetch')?.({
      request: { url: 'http://localhost:9009/_next/static/chunks/webpack-dev-chunk.js', method: 'GET', mode: 'cors' },
      respondWith(p: Promise<unknown>) {
        responded = p
      },
    })
    await responded
    expect(stores.get('yggit-static-v2')?.size ?? 0).toBe(0)

    // 3. Production immutable chunk IS cached in yggit-static-v2
    responded = null
    listeners.get('fetch')?.({
      request: { url: 'http://localhost:9009/_next/static/chunks/prod-immutable.js', method: 'GET', mode: 'cors' },
      respondWith(p: Promise<unknown>) {
        responded = p
      },
    })
    await responded
    expect(stores.get('yggit-static-v2')?.has('http://localhost:9009/_next/static/chunks/prod-immutable.js')).toBe(true)
  })
})
