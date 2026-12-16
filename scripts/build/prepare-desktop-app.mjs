#!/usr/bin/env node
/**
 * Assemble Tauri desktop runtime resources:
 * Next standalone + static + public + `desktop-entry.cjs` → `.desktop-staging/app-root`
 * Strips unused heavy native image libraries (`sharp` / `@img/sharp-libvips-*`), non-runtime sourcemaps/docs/typings,
 * and broken symlinks so the packaged desktop app stays compact and cleanly signable.
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const nextDistDir = process.env.NEXT_DIST_DIR?.trim() || '.next'
const standaloneRoot = path.join(root, nextDistDir, 'standalone')
const stagingDir = path.join(root, '.desktop-staging')
const outRoot = path.join(stagingDir, 'app-root')

function findServerJs(dir, depth = 0) {
  const direct = path.join(dir, 'server.js')
  if (existsSync(direct)) return direct
  if (depth >= 4 || !existsSync(dir)) return null
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = path.join(dir, name)
    if (!statSync(full).isDirectory()) continue
    const hit = findServerJs(full, depth + 1)
    if (hit) return hit
  }
  return null
}

function copyDir(from, to) {
  if (!existsSync(from)) throw new Error(`Missing directory: ${from}`)
  mkdirSync(path.dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true })
}

/**
 * Remove unused `sharp` / `libvips` binaries (~18 MB; all UI `<Image>` tags use `unoptimized`)
 * and non-runtime files (`*.map`, `*.d.ts`, `*.d.mts`, `README.md`, `CHANGELOG.md`).
 */
function pruneUnusedRuntimeBloat(appRoot) {
  let removedBytes = 0
  const pnpmDir = path.join(appRoot, 'node_modules', '.pnpm')
  if (existsSync(pnpmDir)) {
    for (const pkg of readdirSync(pnpmDir)) {
      if (pkg.startsWith('@img+sharp') || pkg.startsWith('sharp@') || pkg.startsWith('@img+colour@')) {
        const target = path.join(pnpmDir, pkg)
        removedBytes += dirSizeBytes(target)
        rmSync(target, { recursive: true, force: true })
      }
    }
  }
  const topSharp = path.join(appRoot, 'node_modules', 'sharp')
  if (existsSync(topSharp)) {
    rmSync(topSharp, { recursive: true, force: true })
  }

  const walkStrip = (dir) => {
    if (!existsSync(dir)) return
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name)
      let lst
      try {
        lst = lstatSync(full)
      } catch {
        continue
      }
      if (lst.isSymbolicLink()) continue
      if (lst.isDirectory()) {
        walkStrip(full)
        continue
      }
      const lower = name.toLowerCase()
      if (
        lower.endsWith('.js.map') ||
        lower.endsWith('.mjs.map') ||
        lower.endsWith('.cjs.map') ||
        lower.endsWith('.d.ts') ||
        lower.endsWith('.d.mts') ||
        lower === 'readme.md' ||
        lower === 'changelog.md' ||
        lower === 'history.md'
      ) {
        removedBytes += lst.size
        rmSync(full, { force: true })
      }
    }
  }

  walkStrip(path.join(appRoot, 'node_modules'))
  return removedBytes
}

function dirSizeBytes(dir) {
  if (!existsSync(dir)) return 0
  let sum = 0
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    let lst
    try {
      lst = lstatSync(full)
    } catch {
      continue
    }
    if (lst.isSymbolicLink()) continue
    if (lst.isDirectory()) sum += dirSizeBytes(full)
    else sum += lst.size
  }
  return sum
}

function pruneBrokenSymlinks(dir) {
  if (!existsSync(dir)) return 0
  let pruned = 0
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    let lst
    try {
      lst = lstatSync(full)
    } catch {
      continue
    }
    if (lst.isSymbolicLink()) {
      if (!existsSync(full)) {
        rmSync(full, { force: true })
        pruned += 1
      }
      continue
    }
    if (lst.isDirectory()) {
      pruned += pruneBrokenSymlinks(full)
    }
  }
  return pruned
}

const serverJs = findServerJs(standaloneRoot)
if (!serverJs) {
  console.error('Missing .next/standalone/**/server.js. Run pnpm build with YGGIT_DESKTOP_BUILD=1 first.')
  process.exit(1)
}

const standaloneApp = path.dirname(serverJs)
console.log(`[prepare-desktop-app] standalone ← ${standaloneApp}`)
console.log(`[prepare-desktop-app] out → ${outRoot}`)

rmSync(outRoot, { recursive: true, force: true })
mkdirSync(stagingDir, { recursive: true })
cpSync(standaloneApp, outRoot, { recursive: true, verbatimSymlinks: true })

copyDir(path.join(root, nextDistDir, 'static'), path.join(outRoot, nextDistDir, 'static'))
if (nextDistDir !== '.next') {
  copyDir(path.join(root, nextDistDir, 'static'), path.join(outRoot, '.next', 'static'))
}

const publicDir = path.join(root, 'public')
if (existsSync(publicDir)) {
  copyDir(publicDir, path.join(outRoot, 'public'))
}

cpSync(path.join(__dirname, 'desktop-entry.cjs'), path.join(outRoot, 'desktop-entry.cjs'))

const savedBytes = pruneUnusedRuntimeBloat(outRoot)
const prunedLinks = pruneBrokenSymlinks(outRoot)
writeFileSync(
  path.join(stagingDir, 'manifest.json'),
  JSON.stringify({ preparedAt: new Date().toISOString(), prunedLinks, savedMb: Number((savedBytes / (1024 * 1024)).toFixed(2)) }, null, 2)
)

console.log(
  `[prepare-desktop-app] ok (trimmed ${(savedBytes / (1024 * 1024)).toFixed(1)} MB of unused bloat, pruned ${prunedLinks} broken symlink(s), total ${(dirSizeBytes(outRoot) / (1024 * 1024)).toFixed(1)} MB)`
)
