'use strict'

/**
 * Yggit Desktop App — Electron main process.
 * - Dev: assume Next is already up via `pnpm dev:app` when YGGIT_ELECTRON_EXTERNAL=1;
 *   otherwise spawn `next dev` with YGGIT_SERVICE=app.
 * - Packaged: when `app.isPackaged`, start Next standalone from Resources/app-root.
 */
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.env.PORT || process.env.YGGIT_PORT || process.env.CHAYA_PORT || 9009)
const HOST = process.env.YGGIT_HOST || process.env.CHAYA_HOST || '127.0.0.1'
const ROOT_URL = `http://${HOST}:${PORT}`
const REPO_ROOT = path.join(__dirname, '..')
const APP_ICON = path.join(__dirname, 'assets', 'icon.png')
const EXTERNAL = (process.env.YGGIT_ELECTRON_EXTERNAL || process.env.CHAYA_ELECTRON_EXTERNAL) === '1'
const PACKAGED = app.isPackaged

function applyPackagedEnv() {
  if (!PACKAGED) return
  const appRoot = path.join(process.resourcesPath, 'app-root')
  const dataDir = path.join(app.getPath('userData'), 'data')
  const logsDir = path.join(app.getPath('userData'), 'logs')
  process.env.YGGIT_ROOT = appRoot
  process.env.CHAYA_ROOT = appRoot
  process.env.YGGIT_DATA_DIR = dataDir
  process.env.CHAYA_DATA_DIR = dataDir
  process.env.YGGIT_LOGS_DIR = logsDir
  process.env.CHAYA_LOGS_DIR = logsDir
  process.env.YGGIT_SERVICE = process.env.YGGIT_SERVICE || 'app'
  process.env.CHAYA_SERVICE = process.env.CHAYA_SERVICE || 'app'
}

applyPackagedEnv()

const { ensureAccessToken } = require('../scripts/server/local-access.cjs')
const accessToken = ensureAccessToken()
process.env.YGGIT_AUTH_TOKEN = accessToken
process.env.CHAYA_AUTH_TOKEN = accessToken

/** @type {import('node:child_process').ChildProcess | null} */
let nextProc = null
/** @type {BrowserWindow | null} */
let mainWindow = null
let quitting = false

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForServer(url, timeoutMs = 120_000) {
  const start = Date.now()
  let lastErr = ''
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: 'manual' })
      if (res.status > 0) return
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err)
    }
    await sleep(400)
  }
  throw new Error(`server not ready within ${timeoutMs}ms: ${url}${lastErr ? ` (${lastErr})` : ''}`)
}

function spawnNext(args, { cwd, env }) {
  nextProc = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  nextProc.on('exit', (code, signal) => {
    if (!quitting && code && code !== 0) {
      console.error(`[electron] next exited code=${code} signal=${signal}`)
    }
  })
}

function startStandalone(appRoot) {
  const serverJs = path.join(appRoot, 'server.js')
  if (!fs.existsSync(serverJs)) {
    throw new Error(`Next standalone not found: ${serverJs}`)
  }
  const apiLan = HOST === '127.0.0.1' ? '0' : process.env.YGGIT_API_LAN || process.env.CHAYA_API_LAN
  spawnNext([serverJs], {
    cwd: appRoot,
    env: {
      ...process.env,
      YGGIT_SERVICE: 'app',
      CHAYA_SERVICE: 'app',
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(PORT),
      HOSTNAME: HOST,
      YGGIT_API_LAN: apiLan,
      CHAYA_API_LAN: apiLan,
    },
  })
}

function startNextDev() {
  const apiLan = HOST === '127.0.0.1' ? '0' : process.env.YGGIT_API_LAN || process.env.CHAYA_API_LAN
  const env = {
    ...process.env,
    YGGIT_SERVICE: 'app',
    CHAYA_SERVICE: 'app',
    ELECTRON_RUN_AS_NODE: '1',
    YGGIT_API_LAN: apiLan,
    CHAYA_API_LAN: apiLan,
    FORCE_COLOR: process.env.FORCE_COLOR || '1',
  }
  const args = [path.join(REPO_ROOT, 'scripts/server/next-listen.mjs'), 'dev', '-p', String(PORT), '-H', HOST]
  spawnNext(args, { cwd: REPO_ROOT, env })
}

function startNext() {
  if (EXTERNAL) return
  if (PACKAGED) {
    startStandalone(path.join(process.resourcesPath, 'app-root'))
    return
  }
  startNextDev()
}

const ROOT_ORIGIN = new URL(ROOT_URL).origin

const PRIVACY_SETTINGS_URIS = {
  darwin: {
    files_and_folders: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
    filesystem: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  },
  win32: {
    files_and_folders: 'ms-settings:privacy-broadfilesystemaccess',
    automation: 'ms-settings:privacy',
    filesystem: 'ms-settings:privacy-broadfilesystemaccess',
  },
}

function isTrustedIpcSender(event) {
  const frameUrl = event?.senderFrame?.url || ''
  try {
    return new URL(frameUrl).origin === ROOT_ORIGIN
  } catch {
    return false
  }
}

ipcMain.handle('yggit:pick-directory', async (event, options) => {
  if (!isTrustedIpcSender(event) || !mainWindow || mainWindow.isDestroyed()) {
    return { ok: false, error: 'Untrusted sender frame' }
  }
  const properties = ['openDirectory']
  if (options?.multiple) properties.push('multiSelections')
  const result = await dialog.showOpenDialog(mainWindow, {
    title: typeof options?.prompt === 'string' && options.prompt.trim() ? options.prompt.trim() : 'Select Repository Folder',
    properties,
  })
  if (result.canceled || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
    return { ok: false, cancelled: true }
  }
  return { ok: true, paths: result.filePaths }
})

ipcMain.handle('yggit:open-privacy-settings', async (event, scope) => {
  if (!isTrustedIpcSender(event)) {
    return { ok: false, error: 'Untrusted sender frame' }
  }
  const platformMap = PRIVACY_SETTINGS_URIS[process.platform]
  if (!platformMap) {
    return { ok: false, error: 'Opening system privacy settings is unsupported on this OS' }
  }
  const safeScope = typeof scope === 'string' && Object.prototype.hasOwnProperty.call(platformMap, scope) ? scope : 'files_and_folders'
  await shell.openExternal(platformMap[safeScope])
  return { ok: true }
})

function isSafeExternalHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'Yggit',
    icon: APP_ICON,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalHttpUrl(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  const enforceSameOriginNavigation = (event, targetUrl) => {
    try {
      if (new URL(targetUrl).origin === ROOT_ORIGIN) return
    } catch {
      /* block malformed URLs */
    }
    event.preventDefault()
    if (isSafeExternalHttpUrl(targetUrl)) {
      void shell.openExternal(targetUrl)
    }
  }

  mainWindow.webContents.on('will-navigate', enforceSameOriginNavigation)
  mainWindow.webContents.on('will-redirect', enforceSameOriginNavigation)

  void mainWindow.loadURL(ROOT_URL)
}

function stopNext() {
  if (!nextProc || nextProc.killed) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(nextProc.pid), '/f', '/t'], { shell: true })
    } else {
      nextProc.kill('SIGTERM')
    }
  } catch {
    /* ignore */
  }
  nextProc = null
}

app.whenReady().then(async () => {
  process.env.YGGIT_SERVICE = process.env.YGGIT_SERVICE || 'app'
  process.env.CHAYA_SERVICE = process.env.CHAYA_SERVICE || 'app'
  app.dock?.setIcon(APP_ICON)
  try {
    startNext()
    await waitForServer(ROOT_URL)
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    stopNext()
    app.quit()
    return
  }
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  quitting = true
  stopNext()
})

app.on('window-all-closed', () => {
  stopNext()
  if (process.platform !== 'darwin') app.quit()
})
