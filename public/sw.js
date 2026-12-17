// Service Worker for static assets, media caching, and Web notification click routing.
// Never caches API/Git data, HTML documents, or non-immutable Next.js dev/Turbopack chunks.
const STATIC_CACHE = 'yggit-static-v2'
const MEDIA_CACHE = 'yggit-media-v1'

const MEDIA_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|mp3|ogg|wav)$/i

function isDevOrTurbopackAsset(url) {
  const pathname = url.pathname
  return (
    pathname.includes('turbopack') ||
    pathname.includes('hmr-client') ||
    pathname.includes('next-devtools') ||
    pathname.startsWith('/_next/webpack-hmr') ||
    /\._\.(?:js|css)$/.test(pathname)
  )
}

function isImmutableNextStatic(url) {
  return url.pathname.startsWith('/_next/static/') && !isDevOrTurbopackAsset(url)
}

function hasImmutableCacheHeader(response) {
  const cacheControl = (response && response.headers && response.headers.get('cache-control')) || ''
  return /\bimmutable\b/i.test(cacheControl)
}

function isStaticMediaAsset(url) {
  if (url.pathname.startsWith('/world-tree-assets/') || url.pathname.startsWith('/assets/')) {
    return MEDIA_EXTENSIONS.test(url.pathname) || url.pathname.endsWith('.json')
  }
  return MEDIA_EXTENSIONS.test(url.pathname)
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  const allowed = new Set([STATIC_CACHE, MEDIA_CACHE])
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !allowed.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || request.mode === 'navigate') return

  // Only cache genuinely immutable production Next.js static bundles (never `next dev` no-cache chunks)
  if (isImmutableNextStatic(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) {
          if (hasImmutableCacheHeader(cached)) {
            return cached
          }
          void cache.delete(request)
        }
        const response = await fetch(request)
        if (response.ok && hasImmutableCacheHeader(response)) {
          void cache.put(request, response.clone())
        }
        return response
      })
    )
    return
  }

  // Static images, icons, fonts, and world-tree assets: StaleWhileRevalidate
  if (isStaticMediaAsset(url)) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const cached = await cache.match(request)
        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok) {
              void cache.put(request, response.clone())
            }
            return response
          })
          .catch(() => cached)

        return cached || networkPromise
      })
    )
  }
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  const rawHref = data.href || '/workdesk'
  const rawId = data.id || ''
  const targetUrl = new URL(rawHref, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'yggit:notification-click', href: rawHref, id: rawId })
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
      return undefined
    })
  )
})
