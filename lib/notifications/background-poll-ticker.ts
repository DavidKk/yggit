'use client'

/**
 * Lightweight on-demand Web Worker ticker for Web Local mode when notification subscription is enabled.
 * Dedicated Web Worker timers are exempt from Chromium/Safari 60s+ background-tab DOM timer freezing,
 * ensuring background server Agent runs and SSE reconnections stay responsive while the browser is minimized.
 */
export function startBackgroundNotificationTicker(onTick: () => void, intervalMs = 6_000): () => void {
  if (typeof window === 'undefined') return () => {}

  let stopped = false
  let fallbackTimer: ReturnType<typeof setInterval> | null = null
  let worker: Worker | null = null
  let blobUrl: string | null = null

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const source = `const id = setInterval(() => postMessage('tick'), ${Math.max(2_000, Math.floor(intervalMs))}); onmessage = (e) => { if (e.data === 'stop') { clearInterval(id); close(); } };`
      const blob = new Blob([source], { type: 'application/javascript' })
      blobUrl = URL.createObjectURL(blob)
      worker = new Worker(blobUrl)
      worker.onmessage = () => {
        if (!stopped) onTick()
      }
    } catch {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl)
        blobUrl = null
      }
      worker = null
    }
  }

  if (!worker) {
    fallbackTimer = setInterval(
      () => {
        if (!stopped) onTick()
      },
      Math.max(2_000, intervalMs)
    )
  }

  return () => {
    stopped = true
    if (fallbackTimer !== null) {
      clearInterval(fallbackTimer)
      fallbackTimer = null
    }
    if (worker) {
      try {
        worker.postMessage('stop')
      } catch {
        // Ignore postMessage after termination
      }
      worker.terminate()
      worker = null
    }
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl)
      blobUrl = null
    }
  }
}
