#!/usr/bin/env node
/**
 * Build and package the Yggit desktop application with Tauri v2 + embedded Node 25 sidecar.
 *
 * Flags:
 *   --mac               Build macOS `.app` bundle + release `.zip`
 *   --win               Build Windows NSIS `.exe` installer into `release/`
 *   --linux             Build Linux `.deb`, `.rpm`, and `.AppImage` bundles into `release/`
 *   --dir               Build unpacked desktop bundle (e.g. `release/mac-arm64/Yggit.app`) without zipping
 *   --skip-update-sign  Skip `sign-update-artifacts.mjs` (useful before external Authenticode CI signing)
 *   --target <triple>   Optional Rust target triple (e.g. `aarch64-apple-darwin`, `x86_64-unknown-linux-gnu`)
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { detectHostTargetTriple } from './build/fetch-node-sidecar.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const pkgVersion = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version || '0.0.2'
const releaseDir = path.join(root, 'release')
const stagedAppRoot = path.join(root, '.desktop-staging', 'app-root')

const args = process.argv.slice(2)
const mode =
  args.find((arg) => arg === '--mac' || arg === '--win' || arg === '--linux' || arg === '--dir') ||
  (process.platform === 'darwin' ? '--mac' : process.platform === 'linux' ? '--linux' : '--win')
const skipWeb = args.includes('--skip-web')
const skipUpdateSign = args.includes('--skip-update-sign') || process.env.YGGIT_SKIP_UPDATE_SIGN === '1'
const targetIdx = args.indexOf('--target')
const explicitTarget = targetIdx >= 0 && args[targetIdx + 1] ? args[targetIdx + 1].trim() : ''
const effectiveTriple = explicitTarget || detectHostTargetTriple()

const tauriCliBin = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')

function run(cmd, cmdArgs, extraEnv = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32' && (cmd === 'pnpm' || cmd.endsWith('.cmd')),
    env: { ...process.env, ...extraEnv },
  })
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${cmdArgs.join(' ')}`)
  }
}

function runTauri(tauriArgs, extraEnv = {}) {
  // Invoke Tauri's JS entrypoint directly via Node (shell: false) so Windows cmd.exe never strips quotes in `--config` JSON.
  run(process.execPath, [tauriCliBin, ...tauriArgs], extraEnv)
}

// 1. Build standalone Next.js bundle (`YGGIT_SERVICE=app`), provision Node v25 sidecar, and prune `.desktop-staging/app-root`
if (!skipWeb || !existsSync(path.join(stagedAppRoot, 'server.js'))) {
  run('pnpm', ['build'], {
    YGGIT_DESKTOP_BUILD: '1',
    YGGIT_SERVICE: 'app',
  })
  run(process.execPath, [path.join(root, 'scripts/build/fetch-node-sidecar.mjs'), ...(explicitTarget ? ['--target', explicitTarget] : [])])
  run(process.execPath, [path.join(root, 'scripts/build/prepare-desktop-app.mjs')])
}

if (!existsSync(path.join(stagedAppRoot, 'server.js'))) {
  throw new Error(`Missing staged standalone server at ${stagedAppRoot}/server.js`)
}

const isMacTarget = mode === '--mac' || (mode === '--dir' && process.platform === 'darwin')
const isLinuxTarget = mode === '--linux' || (mode === '--dir' && process.platform === 'linux')

if (isMacTarget) {
  // 2a. Build Tauri `.app` shell, then inject `app-root` preserving `.pnpm` relative symlinks without dereferencing
  const tauriArgs = ['build', '--bundles', 'app']
  if (explicitTarget) {
    tauriArgs.push('--target', explicitTarget)
  }
  runTauri(tauriArgs)

  const targetOutRoot = explicitTarget ? path.join(root, 'src-tauri', 'target', explicitTarget, 'release') : path.join(root, 'src-tauri', 'target', 'release')
  const builtApp = path.join(targetOutRoot, 'bundle', 'macos', 'Yggit.app')
  if (!existsSync(builtApp)) {
    throw new Error(`Tauri macOS bundle not found at ${builtApp}`)
  }

  const destResourcesAppRoot = path.join(builtApp, 'Contents', 'Resources', 'app-root')
  rmSync(destResourcesAppRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  cpSync(stagedAppRoot, destResourcesAppRoot, {
    recursive: true,
    verbatimSymlinks: true,
  })

  // Relocate `Contents/MacOS/yggit-node` into an `LSBackgroundOnly` helper `.app` so macOS never shows an `exec` Dock icon for the Node sidecar
  const rawSidecarBin = path.join(builtApp, 'Contents', 'MacOS', 'yggit-node')
  if (existsSync(rawSidecarBin)) {
    const helperContents = path.join(builtApp, 'Contents', 'Helpers', 'YggitRuntime.app', 'Contents')
    const helperMacOsDir = path.join(helperContents, 'MacOS')
    rmSync(path.join(builtApp, 'Contents', 'Helpers'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    mkdirSync(helperMacOsDir, { recursive: true })
    renameSync(rawSidecarBin, path.join(helperMacOsDir, 'yggit-node'))
    const helperPlist = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      '  <key>CFBundleIdentifier</key>',
      '  <string>app.yggit.workbench.runtime</string>',
      '  <key>CFBundleName</key>',
      '  <string>Yggit Runtime</string>',
      '  <key>CFBundleExecutable</key>',
      '  <string>yggit-node</string>',
      '  <key>CFBundleVersion</key>',
      `  <string>${pkgVersion}</string>`,
      '  <key>CFBundleShortVersionString</key>',
      `  <string>${pkgVersion}</string>`,
      '  <key>CFBundlePackageType</key>',
      '  <string>APPL</string>',
      '  <key>LSBackgroundOnly</key>',
      '  <true/>',
      '  <key>LSUIElement</key>',
      '  <true/>',
      '</dict>',
      '</plist>',
      '',
    ].join('\n')
    writeFileSync(path.join(helperContents, 'Info.plist'), helperPlist, 'utf8')
    run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', path.join(builtApp, 'Contents', 'Helpers', 'YggitRuntime.app')])
  }

  // Ad-hoc sign the complete `.app` (covering `Contents/MacOS/yggit-desktop` and `Contents/Helpers/YggitRuntime.app`)
  run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', builtApp])
  run('codesign', ['--verify', '--deep', '--strict', builtApp])

  const outSubdir = effectiveTriple.startsWith('aarch64') ? 'mac-arm64' : 'mac'
  const releaseArchDir = path.join(releaseDir, outSubdir)
  rmSync(releaseArchDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  mkdirSync(releaseArchDir, { recursive: true })
  const releaseApp = path.join(releaseArchDir, 'Yggit.app')
  execFileSync('ditto', [builtApp, releaseApp], { stdio: 'inherit' })
  console.log(`[dist] macOS bundle ready: ${path.relative(root, releaseApp)}`)

  if (mode === '--mac') {
    run(process.execPath, [path.join(root, 'scripts/build/package-mac-zip.mjs')])
    const updatePlatform = effectiveTriple.startsWith('aarch64') ? 'darwin-aarch64' : 'darwin-x86_64'
    if (!skipUpdateSign) {
      run(process.execPath, [path.join(root, 'scripts/build/sign-update-artifacts.mjs'), '--platform', updatePlatform, '--app-bundle', releaseApp])
    }
  }
} else if (isLinuxTarget) {
  // 2b-linux. Linux bundles (.deb, .rpm, .AppImage): materialize symlinks so bundled packages contain clean files
  const linuxAppRoot = path.join(root, '.desktop-staging', 'app-root-linux')
  rmSync(linuxAppRoot, { recursive: true, force: true })
  cpSync(stagedAppRoot, linuxAppRoot, {
    recursive: true,
    dereference: true,
  })

  const overrideConfig = JSON.stringify({
    bundle: {
      resources: {
        '../.desktop-staging/app-root-linux': 'app-root',
      },
    },
  })
  const bundles = process.env.YGGIT_LINUX_BUNDLES?.trim() || 'deb,rpm,appimage'
  const tauriArgs = ['build', '--bundles', bundles, '--config', overrideConfig]
  if (explicitTarget) {
    tauriArgs.push('--target', explicitTarget)
  }
  runTauri(tauriArgs)

  const targetOutRoot = explicitTarget ? path.join(root, 'src-tauri', 'target', explicitTarget, 'release') : path.join(root, 'src-tauri', 'target', 'release')
  mkdirSync(releaseDir, { recursive: true })
  const bundleBase = path.join(targetOutRoot, 'bundle')
  const linuxPlatform = effectiveTriple.startsWith('aarch64') ? 'linux-aarch64' : 'linux-x86_64'

  for (const [subdir, ext] of [
    ['deb', '.deb'],
    ['rpm', '.rpm'],
    ['appimage', '.AppImage'],
  ]) {
    const dir = path.join(bundleBase, subdir)
    if (!existsSync(dir)) continue
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(ext)) continue
      const dest = path.join(releaseDir, file)
      copyFileSync(path.join(dir, file), dest)
      console.log(`[dist] Linux ${subdir} ready: ${path.relative(root, dest)}`)
      if (ext === '.AppImage' && !skipUpdateSign) {
        run(process.execPath, [path.join(root, 'scripts/build/sign-update-artifacts.mjs'), '--platform', linuxPlatform, '--installer', dest])
      }
    }
  }
} else {
  // 2b-win. Windows NSIS installer: materialize symlinks into `.desktop-staging/app-root-win` (NSIS LZMA solid-compresses duplicates)
  const winAppRoot = path.join(root, '.desktop-staging', 'app-root-win')
  rmSync(winAppRoot, { recursive: true, force: true })
  cpSync(stagedAppRoot, winAppRoot, {
    recursive: true,
    dereference: true,
  })

  const overrideConfig = JSON.stringify({
    bundle: {
      resources: {
        '../.desktop-staging/app-root-win': 'app-root',
      },
    },
  })
  const tauriArgs = ['build', '--bundles', 'nsis', '--config', overrideConfig]
  if (explicitTarget) {
    tauriArgs.push('--target', explicitTarget)
  }
  runTauri(tauriArgs)

  const targetOutRoot = explicitTarget ? path.join(root, 'src-tauri', 'target', explicitTarget, 'release') : path.join(root, 'src-tauri', 'target', 'release')
  const nsisDir = path.join(targetOutRoot, 'bundle', 'nsis')
  mkdirSync(releaseDir, { recursive: true })
  if (existsSync(nsisDir)) {
    for (const file of readdirSync(nsisDir)) {
      if (file.endsWith('.exe')) {
        const dest = path.join(releaseDir, file)
        copyFileSync(path.join(nsisDir, file), dest)
        console.log(`[dist] Windows installer ready: ${path.relative(root, dest)}`)
        if (!skipUpdateSign) {
          run(process.execPath, [path.join(root, 'scripts/build/sign-update-artifacts.mjs'), '--platform', 'windows-x86_64', '--installer', dest])
        }
      }
    }
  }
}
