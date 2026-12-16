#!/usr/bin/env node
/**
 * Provision the bundled Node.js v25.x sidecar binary for Tauri (`src-tauri/binaries/yggit-node-<triple>[.exe]`).
 * - When building for the current host OS/arch and local `process.execPath` is Node >= 24, reuses it directly
 *   (unless `YGGIT_FORCE_DOWNLOAD_NODE=1`), strips debug symbols, and ad-hoc signs on macOS.
 * - When cross-compiling (e.g. `x86_64-apple-darwin` on `arm64` or CI), downloads the latest official Node v25.x
 *   archive from nodejs.org, verifies `SHASUMS256.txt`, caches in `.cache/node-sidecar/`, strips, and signs.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const cacheDir = path.join(root, '.cache', 'node-sidecar')
const binariesDir = path.join(root, 'src-tauri', 'binaries')

const TRIPLE_TO_NODE_DIST = {
  'aarch64-apple-darwin': { os: 'darwin', arch: 'arm64', ext: 'tar.gz' },
  'x86_64-apple-darwin': { os: 'darwin', arch: 'x64', ext: 'tar.gz' },
  'x86_64-pc-windows-msvc': { os: 'win', arch: 'x64', ext: 'zip' },
  'aarch64-pc-windows-msvc': { os: 'win', arch: 'arm64', ext: 'zip' },
  'x86_64-unknown-linux-gnu': { os: 'linux', arch: 'x64', ext: 'tar.gz' },
  'aarch64-unknown-linux-gnu': { os: 'linux', arch: 'arm64', ext: 'tar.gz' },
}

export function detectHostTargetTriple() {
  try {
    const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const match = out.match(/^host:\s+(\S+)/m)
    if (match?.[1]) return match[1].trim()
  } catch {
    /* Fall back to platform/arch mapping. */
  }
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin'
  }
  if (process.platform === 'win32') {
    return process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
  }
  return process.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu'
}

function parseTargetArg(argv) {
  const idx = argv.indexOf('--target')
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1].trim()
  return detectHostTargetTriple()
}

function stripAndSignBinary(binPath, targetTriple) {
  const isWinTarget = targetTriple.includes('windows')
  if (isWinTarget) return

  chmodSync(binPath, 0o755)
  if (process.platform === 'darwin' && targetTriple.includes('apple-darwin')) {
    spawnSync('strip', [binPath], { stdio: 'ignore' })
    const sign = spawnSync('codesign', ['--force', '--sign', '-', '--timestamp=none', binPath], {
      encoding: 'utf8',
    })
    if (sign.status !== 0) {
      throw new Error(`Failed to ad-hoc sign sidecar binary: ${sign.stderr || sign.stdout}`)
    }
  } else if (process.platform === 'linux' && targetTriple.includes('linux')) {
    spawnSync('strip', ['--strip-unneeded', binPath], { stdio: 'ignore' })
  }
}

async function downloadOfficialNodeSidecar(targetTriple, destPath) {
  const spec = TRIPLE_TO_NODE_DIST[targetTriple]
  if (!spec) {
    throw new Error(`Unsupported target triple for Node sidecar: ${targetTriple}`)
  }

  const channel = (process.env.YGGIT_NODE_SIDECAR_VERSION || 'latest-v25.x').trim()
  const baseUrl = channel.startsWith('v') ? `https://nodejs.org/dist/${channel}` : `https://nodejs.org/dist/${channel}`
  console.log(`[fetch-node-sidecar] fetching SHASUMS256 from ${baseUrl}/SHASUMS256.txt`)

  const sumsRes = await fetch(`${baseUrl}/SHASUMS256.txt`)
  if (!sumsRes.ok) {
    throw new Error(`Failed to fetch Node SHASUMS256.txt (${sumsRes.status})`)
  }
  const sumsText = await sumsRes.text()
  const suffix = `-${spec.os}-${spec.arch}.${spec.ext}`
  let expectedSha = ''
  let archiveName = ''
  for (const line of sumsText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const [sha, file] = trimmed.split(/\s+/)
    if (sha && file && file.startsWith('node-v') && file.endsWith(suffix)) {
      expectedSha = sha
      archiveName = file
      break
    }
  }
  if (!archiveName || !expectedSha) {
    throw new Error(`No matching Node archive (*${suffix}) found in ${baseUrl}/SHASUMS256.txt`)
  }

  mkdirSync(cacheDir, { recursive: true })
  const archivePath = path.join(cacheDir, archiveName)
  let cacheValid = false
  if (existsSync(archivePath)) {
    const actual = createHash('sha256').update(readFileSync(archivePath)).digest('hex')
    cacheValid = actual === expectedSha
  }

  if (!cacheValid) {
    console.log(`[fetch-node-sidecar] downloading ${baseUrl}/${archiveName}`)
    const archiveRes = await fetch(`${baseUrl}/${archiveName}`)
    if (!archiveRes.ok) {
      throw new Error(`Failed to download ${archiveName} (${archiveRes.status})`)
    }
    const buf = Buffer.from(await archiveRes.arrayBuffer())
    const actualSha = createHash('sha256').update(buf).digest('hex')
    if (actualSha !== expectedSha) {
      throw new Error(`SHA256 mismatch for ${archiveName}: expected ${expectedSha}, got ${actualSha}`)
    }
    writeFileSync(archivePath, buf)
  }

  const extractDir = path.join(cacheDir, `extract-${targetTriple}-${Date.now()}`)
  mkdirSync(extractDir, { recursive: true })
  try {
    if (spec.ext === 'tar.gz') {
      execFileSync('tar', ['-xzf', archivePath, '-C', extractDir])
    } else if (process.platform === 'win32') {
      execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path '${archivePath}' -DestinationPath '${extractDir}' -Force`])
    } else {
      execFileSync('unzip', ['-q', archivePath, '-d', extractDir])
    }

    const folderName = archiveName.slice(0, -`.${spec.ext}`.length)
    const extractedNode = spec.os === 'win' ? path.join(extractDir, folderName, 'node.exe') : path.join(extractDir, folderName, 'bin', 'node')
    if (!existsSync(extractedNode)) {
      throw new Error(`Extracted Node binary not found at ${extractedNode}`)
    }
    mkdirSync(path.dirname(destPath), { recursive: true })
    copyFileSync(extractedNode, destPath)
  } finally {
    rmSync(extractDir, { recursive: true, force: true })
  }
}

function isSelfContainedNodeBinary(binPath) {
  try {
    const stats = statSync(binPath)
    // Official standalone Node binaries are >= 30 MB; Homebrew/distro dynamic stubs are < 5 MB.
    if (stats.size < 30 * 1024 * 1024) {
      return false
    }
    if (process.platform === 'darwin') {
      const out = execFileSync('otool', ['-L', binPath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const lines = out
        .split(/\r?\n/)
        .slice(1)
        .map((line) => line.trim().split(/\s+/)[0])
        .filter(Boolean)
      for (const dep of lines) {
        if (!dep.startsWith('/usr/lib/') && !dep.startsWith('/System/Library/')) {
          return false
        }
      }
    }
    return true
  } catch {
    return false
  }
}

export async function provisionNodeSidecar(targetTriple = detectHostTargetTriple()) {
  const isWinTarget = targetTriple.includes('windows')
  const destName = `yggit-node-${targetTriple}${isWinTarget ? '.exe' : ''}`
  const destPath = path.join(binariesDir, destName)
  mkdirSync(binariesDir, { recursive: true })

  const hostTriple = detectHostTargetTriple()
  const hostMajor = Number(process.versions.node.split('.')[0] || 0)
  const canReuseHostNode =
    targetTriple === hostTriple &&
    process.env.YGGIT_FORCE_DOWNLOAD_NODE !== '1' &&
    hostMajor >= 24 &&
    !process.versions.electron &&
    existsSync(process.execPath) &&
    isSelfContainedNodeBinary(process.execPath)

  if (canReuseHostNode) {
    console.log(`[fetch-node-sidecar] reusing self-contained host Node ${process.version} (${process.execPath}) → ${destName}`)
    copyFileSync(process.execPath, destPath)
  } else {
    await downloadOfficialNodeSidecar(targetTriple, destPath)
  }

  stripAndSignBinary(destPath, targetTriple)
  const sizeMb = (statSync(destPath).size / (1024 * 1024)).toFixed(1)
  for (const existing of readdirSync(binariesDir)) {
    if (existing === destName) {
      console.log(`[fetch-node-sidecar] ready: ${destPath} (${sizeMb} MB)`)
    }
  }
  return destPath
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = parseTargetArg(process.argv.slice(2))
  provisionNodeSidecar(target).catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
