'use client'

import { useEffect } from 'react'

/** Register the static-asset Service Worker in production browser contexts, and refresh existing registrations in dev. */
export function StaticAssetCacheRegistrar() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return
    }
    if (process.env.NODE_ENV !== 'production') {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.update().catch(() => undefined))))
        .catch(() => undefined)
      return
    }
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Ignore registration failures in restricted environments
    })
  }, [])

  return null
}
