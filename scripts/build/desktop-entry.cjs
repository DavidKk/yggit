'use strict'

/**
 * Desktop Sidecar Entrypoint Wrapper (`desktop-entry.cjs`).
 * Monitors `stdin` EOF from the parent Tauri host process so that even if the host
 * crashes or receives `SIGKILL`, the Node sidecar exits immediately without leaving
 * an orphan process occupying the loopback port.
 */
if (process.env.YGGIT_PARENT_WATCHDOG === '1') {
  process.stdin.resume()
  const exitOnParentClose = () => {
    process.exit(0)
  }
  process.stdin.on('end', exitOnParentClose)
  process.stdin.on('close', exitOnParentClose)
  process.stdin.on('error', exitOnParentClose)
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    process.exit(0)
  })
}

require('./server.js')
