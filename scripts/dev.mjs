#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import concurrently from 'concurrently'

import ensureListenPortMod from './server/ensure-listen-port.cjs'

const { ensureListenPort } = ensureListenPortMod
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
const isApp = args.includes('--app')
const isLoopback = isApp || args.includes('--loopback')
const service = isApp ? 'app' : 'local'
const apiLan = isLoopback ? '0' : '1'
const host = isLoopback ? '127.0.0.1' : '0.0.0.0'
const isSymlinkNodeModules = (() => {
  try {
    return fs.lstatSync(path.join(root, 'node_modules')).isSymbolicLink()
  } catch {
    return false
  }
})()
const webpackFlag = args.includes('--webpack') || isSymlinkNodeModules ? '--webpack ' : ''
const port = process.env.PORT || '9009'

// 1. Ensure target port is free (and ensure cached Tauri externalBin exists when running `pnpm dev:app`)
await ensureListenPort(port)
if (isApp) {
  const sidecarRes = spawnSync(process.execPath, [path.join(root, 'scripts/build/fetch-node-sidecar.mjs')], {
    cwd: root,
    stdio: 'inherit',
  })
  if (sidecarRes.status !== 0) {
    process.exit(sidecarRes.status ?? 1)
  }
}

// 2. Run Next.js HMR dev server (+ Tauri native shell with live hot-reload when `--app` is passed)
const commands = [
  {
    command: `node scripts/server/next-listen.mjs dev ${webpackFlag}-p ${port} -H ${host}`,
    name: 'next',
    prefixColor: 'blue',
    env: { YGGIT_SERVICE: service, YGGIT_API_LAN: apiLan, CHAYA_SERVICE: service, CHAYA_API_LAN: apiLan },
  },
]

if (isApp) {
  commands.push({
    command: `pnpm exec tauri dev --config "{\\"build\\":{\\"devUrl\\":\\"http://127.0.0.1:${port}\\"}}"`,
    name: 'tauri',
    prefixColor: 'cyan',
    env: {
      YGGIT_SERVICE: 'app',
      CHAYA_SERVICE: 'app',
      YGGIT_DESKTOP_EXTERNAL: '1',
      PORT: String(port),
    },
  })
}

const { result } = concurrently(commands, {
  cwd: root,
  killOthers: ['failure', 'success'],
})

result.catch((error) => {
  if (Array.isArray(error)) {
    const failed = error.find((e) => e.exitCode !== 0 && e.exitCode !== null)
    if (failed) process.exit(failed.exitCode ?? 1)
  }
  process.exit(0)
})
