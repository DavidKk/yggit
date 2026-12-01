import os from 'node:os'

import type { NextConfig } from 'next'
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants'

import type { BuildTarget } from './lib/service-mode/target'

/** Allow HMR / `_next/*` when opened via LAN IP in dev (page loads but scripts would otherwise be blocked). */
function allowedDevHosts(): string[] {
  const hosts = new Set<string>(['127.0.0.1', 'localhost'])
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      const v4 = a.family === 'IPv4' || (a.family as unknown) === 4
      if (v4 && !a.internal) hosts.add(a.address)
    }
  }
  return [...hosts]
}

function buildTarget(phase: string): BuildTarget {
  if (phase === PHASE_DEVELOPMENT_SERVER) return 'dev'
  const explicit = (process.env.YGGIT_TARGET || process.env.CHAYA_TARGET)?.trim().toLowerCase()
  if (explicit && explicit !== 'cloud' && explicit !== 'server') {
    throw new Error(`YGGIT_TARGET 配置无效：${explicit}；只支持 cloud、server`)
  }
  if (process.env.VERCEL === '1' || explicit === 'cloud') return 'cloud'
  return 'server'
}

const BASE_EXTENSIONS = ['tsx', 'ts', 'jsx', 'js']
const withSuffix = (suffix: string) => BASE_EXTENSIONS.map((ext) => `${suffix}.${ext}`)

/** `*.server.*` 路由只进 dev / server 构建；`*.dev.*` 只进 dev。cloud 构建按扩展名直接不收录这些文件。 */
function pageExtensions(target: BuildTarget): string[] {
  if (target === 'dev') return [...withSuffix('dev'), ...withSuffix('server'), ...BASE_EXTENSIONS]
  if (target === 'server') return [...withSuffix('server'), ...BASE_EXTENSIONS]
  return BASE_EXTENSIONS
}

export default function nextConfig(phase: string): NextConfig {
  const target = buildTarget(phase)
  const electron = (process.env.YGGIT_ELECTRON_BUILD || process.env.CHAYA_ELECTRON_BUILD) === '1'
  if (electron && target === 'cloud') throw new Error('YGGIT_ELECTRON_BUILD 需要 server 构建，不能与 cloud 同时开启')
  const customDistDir = process.env.NEXT_DIST_DIR?.trim()
  return {
    ...(customDistDir ? { distDir: customDistDir } : {}),
    experimental: {
      // Prevent Turbopack `.next/dev/cache/turbopack/*.sst` corruption across restarts and parallel dev runs.
      turbopackFileSystemCacheForDev: false,
    },
    allowedDevOrigins: allowedDevHosts(),
    pageExtensions: pageExtensions(target),
    env: { NEXT_PUBLIC_YGGIT_TARGET: target, NEXT_PUBLIC_CHAYA_TARGET: target },
    devIndicators: false,
    async redirects() {
      return [
        { source: '/game', destination: '/', permanent: false },
        { source: '/game/:path*', destination: '/', permanent: false },
        { source: '/cheat', destination: '/', permanent: false },
        { source: '/cheat/:path*', destination: '/', permanent: false },
        { source: '/translate', destination: '/', permanent: false },
        { source: '/translate/:path*', destination: '/', permanent: false },
      ]
    },
    // Native PTY binding (Gemini / Antigravity login); bundling would drop its prebuilt `.node` files.
    serverExternalPackages: ['@lydell/node-pty'],
    // Electron installers need standalone; skip for Vercel / plain `next build`
    ...(electron ? { output: 'standalone' as const } : {}),
    webpack(config, { dev, isServer }) {
      if (!isServer) {
        config.resolve = config.resolve || {}
        config.resolve.alias = {
          ...(config.resolve.alias || {}),
          sharp: false,
          'onnxruntime-node': false,
        }
      }
      if (dev) {
        config.watchOptions = {
          aggregateTimeout: 800, // 800ms debounce buffer: prevents frantic re-compilations on rapid sequential edits
          poll: false,
          ignored: ['**/node_modules/**', '**/.git/**', '**/.gemini/**', '**/brain/**', '**/.system_generated/**', '**/docs/**', '**/__tests__/**', '**/.next/cache/**'],
        }
      }
      return config
    },
  }
}
