#!/usr/bin/env node
/**
 * Post-assembly packager and Ed25519 (Minisign) signer for Yggit desktop auto-update artifacts.
 *
 * Modes:
 * 1. Per-platform post-build signing (called by `scripts/dist.mjs` AFTER all sidecar/app-root injections and OS codesign):
 *    node scripts/build/sign-update-artifacts.mjs --platform darwin-aarch64 --app-bundle release/mac-arm64/Yggit.app
 *    node scripts/build/sign-update-artifacts.mjs --platform windows-x86_64 --installer release/Yggit_0.0.2_x64-setup.exe
 *
 * 2. Multi-platform manifest aggregation & detached manifest signing (called in CI release job):
 *    node scripts/build/sign-update-artifacts.mjs --assemble-manifest --dir dist-out --tag v0.0.3
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const tauriCliBin = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const pkgJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

const args = process.argv.slice(2)
function getArg(flag) {
  const idx = args.indexOf(flag)
  return idx >= 0 && args[idx + 1] ? args[idx + 1].trim() : ''
}

const requireKey = args.includes('--require-key') || Boolean(process.env.GITHUB_REF && process.env.GITHUB_REF.startsWith('refs/tags/v'))

function computeSha256AndSize(filePath) {
  const buf = readFileSync(filePath)
  const sha256 = createHash('sha256').update(buf).digest('hex')
  const size = statSync(filePath).size
  return { sha256, size }
}

function resolveSigningKeySource() {
  const envInline = (process.env.TAURI_SIGNING_PRIVATE_KEY || '').trim()
  if (envInline) {
    if (existsSync(envInline)) {
      return { mode: 'file', value: envInline }
    }
    return { mode: 'inline', value: envInline }
  }
  const envPath = (process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || '').trim()
  if (envPath && existsSync(envPath)) {
    return { mode: 'file', value: envPath }
  }
  if (process.env.CI !== 'true') {
    const localDefault = path.join(os.homedir(), '.tauri', 'yggit-updater.key')
    if (existsSync(localDefault)) {
      return { mode: 'file', value: localDefault }
    }
  }
  return null
}

function signFileWithTauriSigner(targetFilePath, keySource, appVersion) {
  const sigPath = `${targetFilePath}.sig`
  rmSync(sigPath, { force: true })

  let tempKeyDir = ''
  let keyFilePath = keySource.value
  try {
    if (keySource.mode !== 'file') {
      // Write inline private keys to a strict 0600 temp file so Windows cmd/ps quoting & newlines never corrupt keys.
      tempKeyDir = mkdtempSync(path.join(os.tmpdir(), 'yggit-signer-'))
      keyFilePath = path.join(tempKeyDir, 'updater.key')
      const normalizedKey = keySource.value.replace(/\r\n/g, '\n').trim()
      writeFileSync(keyFilePath, normalizedKey, 'utf8')
      if (process.platform !== 'win32') {
        chmodSync(keyFilePath, 0o600)
      }
    }

    const password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? ''
    const signArgs = [tauriCliBin, 'signer', 'sign', '-f', keyFilePath, '-p', password]
    if (appVersion) {
      signArgs.push('--app-version', appVersion)
    }
    signArgs.push(targetFilePath)

    // Strip Tauri signing env vars because tauri-cli rejects receiving both -f/--private-key-path and env TAURI_SIGNING_PRIVATE_KEY.
    const childEnv = { ...process.env }
    delete childEnv.TAURI_SIGNING_PRIVATE_KEY
    delete childEnv.TAURI_SIGNING_PRIVATE_KEY_PATH
    delete childEnv.TAURI_SIGNING_PRIVATE_KEY_PASSWORD

    const res = spawnSync(process.execPath, signArgs, {
      cwd: root,
      stdio: 'inherit',
      env: childEnv,
    })
    if (res.status !== 0 || !existsSync(sigPath)) {
      throw new Error(`[sign-update] Failed to sign ${path.basename(targetFilePath)} with tauri signer`)
    }
    return readFileSync(sigPath, 'utf8').trim()
  } finally {
    if (tempKeyDir) {
      rmSync(tempKeyDir, { recursive: true, force: true })
    }
  }
}

if (args.includes('--assemble-manifest')) {
  const outDir = path.resolve(root, getArg('--dir') || 'release')
  const rawTag = getArg('--tag') || process.env.GITHUB_REF_NAME || `v${pkgJson.version}`
  const cleanVersion = rawTag.replace(/^v/, '')
  const repoSlug = (process.env.GITHUB_REPOSITORY || 'DavidKk/yggit').trim()
  const notes = (process.env.YGGIT_RELEASE_NOTES || '').trim()

  const keySource = resolveSigningKeySource()
  if (!keySource) {
    throw new Error('[sign-update] TAURI_SIGNING_PRIVATE_KEY is required to assemble and sign latest.json')
  }

  const metaFiles = existsSync(outDir) ? readdirSync(outDir).filter((f) => f.startsWith('update-meta-') && f.endsWith('.json')) : []
  if (metaFiles.length === 0) {
    throw new Error(`[sign-update] No update-meta-*.json files found in ${outDir}`)
  }

  const platforms = {}
  for (const metaFile of metaFiles) {
    const meta = JSON.parse(readFileSync(path.join(outDir, metaFile), 'utf8'))
    if (!meta.platform || !meta.fileName || !meta.sha256 || !meta.signature || !meta.size) {
      throw new Error(`[sign-update] Incomplete platform metadata in ${metaFile}`)
    }
    platforms[meta.platform] = {
      url: `https://github.com/${repoSlug}/releases/download/${rawTag}/${meta.fileName}`,
      size: meta.size,
      sha256: meta.sha256,
      signature: meta.signature,
    }
  }

  const manifest = {
    schemaVersion: 1,
    version: cleanVersion,
    pubDate: new Date().toISOString(),
    ...(notes ? { notes } : {}),
    platforms,
  }

  const manifestPath = path.join(outDir, 'latest.json')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  signFileWithTauriSigner(manifestPath, keySource, '')
  console.log(`[sign-update] Signed latest.json + latest.json.sig for ${rawTag} (${Object.keys(platforms).join(', ')})`)
  process.exit(0)
}

const platform = getArg('--platform')
const appBundleArg = getArg('--app-bundle')
const installerArg = getArg('--installer')
const releaseDir = path.join(root, 'release')
const version = pkgJson.version

if (!platform) {
  throw new Error('[sign-update] Missing --platform <darwin-aarch64|darwin-x86_64|windows-x86_64|linux-x86_64|linux-aarch64>')
}

mkdirSync(releaseDir, { recursive: true })
let artifactPath = ''

if (appBundleArg) {
  const bundleAbs = path.resolve(root, appBundleArg)
  if (!existsSync(bundleAbs)) {
    throw new Error(`[sign-update] macOS bundle not found at ${bundleAbs}`)
  }
  const archLabel = platform.endsWith('aarch64') ? 'aarch64' : 'x64'
  const archiveName = `Yggit-${version}-${archLabel}.app.tar.gz`
  artifactPath = path.join(releaseDir, archiveName)
  rmSync(artifactPath, { force: true })

  const tarRes = spawnSync('tar', ['-czf', artifactPath, '-C', path.dirname(bundleAbs), path.basename(bundleAbs)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
  if (tarRes.status !== 0 || !existsSync(artifactPath)) {
    throw new Error(`[sign-update] Failed to archive ${bundleAbs} into ${artifactPath}`)
  }
} else if (installerArg) {
  artifactPath = path.resolve(root, installerArg)
  if (!existsSync(artifactPath)) {
    throw new Error(`[sign-update] Installer not found at ${artifactPath}`)
  }
} else {
  throw new Error('[sign-update] Specify either --app-bundle or --installer')
}

const keySource = resolveSigningKeySource()
if (!keySource) {
  if (requireKey) {
    throw new Error('[sign-update] Refusing unsigned release tag build: TAURI_SIGNING_PRIVATE_KEY is missing')
  }
  console.log(`[sign-update] Skipping Ed25519 signature for ${path.basename(artifactPath)} (no signing key configured)`)
  process.exit(0)
}

const { sha256, size } = computeSha256AndSize(artifactPath)
const signature = signFileWithTauriSigner(artifactPath, keySource, version)

const metaOut = path.join(releaseDir, `update-meta-${platform}.json`)
writeFileSync(
  metaOut,
  `${JSON.stringify(
    {
      platform,
      version,
      fileName: path.basename(artifactPath),
      size,
      sha256,
      signature,
    },
    null,
    2
  )}\n`,
  'utf8'
)

console.log(`[sign-update] Verified & signed ${path.basename(artifactPath)} (sha256=${sha256.slice(0, 16)}…, size=${size})`)
