#!/usr/bin/env node
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { cleanupPassedTestResults, removeE2eArtifacts } from './e2e-cleanup.cjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const playwrightBin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'playwright.cmd' : 'playwright')

const PROXY_KEYS = ['http_proxy', 'https_proxy', 'all_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']

function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close((err) => {
        if (err) reject(err)
        else resolve(port)
      })
    })
  })
}

function buildSanitizedEnv(baseUrl, port) {
  const env = { ...process.env }
  for (const key of PROXY_KEYS) {
    delete env[key]
  }
  env.NO_PROXY = 'localhost,127.0.0.1'
  env.no_proxy = 'localhost,127.0.0.1'
  env.PORT = String(port)
  env.PLAYWRIGHT_BASE_URL = baseUrl
  if (!env.NEXT_DIST_DIR?.trim()) {
    env.NEXT_DIST_DIR = '.next-e2e'
  }
  return env
}

const explicitUrl = process.env.PLAYWRIGHT_BASE_URL?.trim()
const explicitPort = process.env.PORT?.trim()

let port = explicitPort
let baseUrl = explicitUrl

if (explicitUrl && !explicitPort) {
  try {
    const parsed = new URL(explicitUrl)
    port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
  } catch {
    port = '3199'
  }
} else if (!explicitUrl && explicitPort) {
  baseUrl = `http://127.0.0.1:${explicitPort}`
} else if (!explicitUrl && !explicitPort) {
  const freePort = await allocateFreePort()
  port = String(freePort)
  baseUrl = `http://127.0.0.1:${freePort}`
}

removeE2eArtifacts({ includeTestResults: true })

const args = ['test', ...process.argv.slice(2)]
const child = spawn(playwrightBin, args, {
  cwd: root,
  env: buildSanitizedEnv(baseUrl, port),
  stdio: 'inherit',
  shell: process.platform === 'win32',
})

child.on('exit', (code, signal) => {
  cleanupPassedTestResults()
  if (signal) process.kill(process.pid, signal)
  process.exit(code ?? 1)
})
