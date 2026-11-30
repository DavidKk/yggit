'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'

export type BrowserCapabilityId = 'fileSystemAccess' | 'fileSystemObserver' | 'indexedDB' | 'webCrypto' | 'clipboard'

export type OptionalCapabilityId = 'webGpu' | 'builtInAi' | 'webMcp'

export type CanIUseDebugMode = 'real' | 'observer-unsupported' | 'browser-unsupported' | 'insecure-http'

export type BrowserSupportLevel = 'ready' | 'limited' | 'unsupported'

export type BrowserContextLabel = 'localhost' | 'HTTPS' | 'HTTP'

export interface BrowserCapabilityItem<TId extends string = BrowserCapabilityId> {
  id: TId
  supported: boolean
  /** Exact Web/HTML API interface probed for this capability. */
  api: string
  /** Direct CanIUse compatibility table URL for the probed Web API. */
  caniuseUrl: string
}

export interface BrowserCapabilitiesReport {
  ready: boolean
  level: BrowserSupportLevel
  browserLabel: string
  contextLabel: BrowserContextLabel
  secureContext: boolean
  unsupportedCount: number
  items: BrowserCapabilityItem<BrowserCapabilityId>[]
  optionalItems: BrowserCapabilityItem<OptionalCapabilityId>[]
}

export interface BrowserCapabilityEnv {
  userAgent?: string
  isSecureContext?: boolean
  hostname?: string
  protocol?: string
  hasDirectoryPicker?: boolean
  hasFileSystemObserver?: boolean
  hasIndexedDB?: boolean
  hasWebCrypto?: boolean
  hasClipboardWrite?: boolean
  hasWebGpu?: boolean
  hasBuiltInAi?: boolean
  hasWebMcp?: boolean
}

let debugMode: CanIUseDebugMode = 'real'
const debugListeners = new Set<() => void>()

function emitDebugMode() {
  for (const listener of debugListeners) listener()
}

function subscribeDebugMode(listener: () => void) {
  debugListeners.add(listener)
  return () => debugListeners.delete(listener)
}

export function getCanIUseDebugMode(): CanIUseDebugMode {
  return debugMode
}

export function setCanIUseDebugMode(next: CanIUseDebugMode) {
  if (debugMode === next) return
  debugMode = next
  emitDebugMode()
}

export function useCanIUseDebugMode(): CanIUseDebugMode {
  return useSyncExternalStore(subscribeDebugMode, getCanIUseDebugMode, () => 'real' as const)
}

export function detectBrowserLabel(userAgent: string): string {
  const ua = userAgent || ''
  const edge = ua.match(/\bEdgA?\/(\d+)/i)
  if (edge) return `Edge ${edge[1]}`

  const opr = ua.match(/\bOPR\/(\d+)/i)
  if (opr) return `Opera ${opr[1]}`

  const firefox = ua.match(/\bFirefox\/(\d+)/i)
  if (firefox) return `Firefox ${firefox[1]}`

  const chrome = ua.match(/\b(?:Chrome|CriOS)\/(\d+)/i)
  if (chrome) return `Chrome ${chrome[1]}`

  if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua)) {
    const version = ua.match(/\bVersion\/(\d+(?:\.\d+)?)/i)
    return version ? `Safari ${version[1]}` : 'Safari'
  }

  return 'Browser'
}

function runtimeHasBuiltInAi(): boolean {
  if (typeof globalThis === 'undefined') return false
  const win = globalThis as unknown as {
    LanguageModel?: { create?: unknown }
    ai?: { languageModel?: { create?: unknown } }
  }
  return typeof win.LanguageModel?.create === 'function' || typeof win.ai?.languageModel?.create === 'function'
}

function runtimeHasWebMcp(): boolean {
  const docContext = typeof document !== 'undefined' ? (document as Document & { modelContext?: { registerTool?: unknown } }).modelContext : undefined
  if (typeof docContext?.registerTool === 'function') return true
  const navContext = typeof navigator !== 'undefined' ? (navigator as Navigator & { modelContext?: { registerTool?: unknown } }).modelContext : undefined
  return typeof navContext?.registerTool === 'function'
}

export function detectContextLabel(env?: Pick<BrowserCapabilityEnv, 'isSecureContext' | 'hostname' | 'protocol'>): BrowserContextLabel {
  const secureContext = env?.isSecureContext ?? (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true)
  if (!secureContext) return 'HTTP'
  const hostname = env?.hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost')) {
    return 'localhost'
  }
  const protocol = env?.protocol ?? (typeof window !== 'undefined' ? window.location.protocol : '')
  if (protocol === 'https:') return 'HTTPS'
  return hostname ? 'HTTPS' : 'localhost'
}

export function detectBrowserCapabilities(env?: BrowserCapabilityEnv): BrowserCapabilitiesReport {
  const ua = env?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  const secureContext = env?.isSecureContext ?? (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true)
  const contextLabel = detectContextLabel({
    isSecureContext: secureContext,
    hostname: env?.hostname,
    protocol: env?.protocol,
  })
  const hasDirectoryPicker = env?.hasDirectoryPicker ?? (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function')
  const hasFileSystemObserver =
    env?.hasFileSystemObserver ?? (typeof globalThis !== 'undefined' && typeof (globalThis as { FileSystemObserver?: unknown }).FileSystemObserver === 'function')
  const hasIndexedDB = env?.hasIndexedDB ?? (typeof window !== 'undefined' && Boolean(window.indexedDB))
  const hasWebCrypto = env?.hasWebCrypto ?? (typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle))
  const hasClipboardWrite = env?.hasClipboardWrite ?? (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function')
  const hasWebGpu = env?.hasWebGpu ?? (typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { gpu?: unknown }).gpu))
  const hasBuiltInAi = env?.hasBuiltInAi ?? runtimeHasBuiltInAi()
  const hasWebMcp = env?.hasWebMcp ?? runtimeHasWebMcp()

  const items: BrowserCapabilityItem<BrowserCapabilityId>[] = [
    {
      id: 'fileSystemAccess',
      supported: hasDirectoryPicker,
      api: 'showDirectoryPicker()',
      caniuseUrl: 'https://caniuse.com/mdn-api_window_showdirectorypicker',
    },
    {
      id: 'fileSystemObserver',
      supported: hasFileSystemObserver,
      api: 'FileSystemObserver',
      caniuseUrl: 'https://caniuse.com/mdn-api_filesystemobserver',
    },
    {
      id: 'indexedDB',
      supported: hasIndexedDB,
      api: 'indexedDB',
      caniuseUrl: 'https://caniuse.com/indexeddb',
    },
    {
      id: 'webCrypto',
      supported: hasWebCrypto,
      api: 'crypto.subtle',
      caniuseUrl: 'https://caniuse.com/cryptography',
    },
    {
      id: 'clipboard',
      supported: hasClipboardWrite,
      api: 'clipboard.writeText()',
      caniuseUrl: 'https://caniuse.com/mdn-api_clipboard_writetext',
    },
  ]

  const optionalItems: BrowserCapabilityItem<OptionalCapabilityId>[] = [
    {
      id: 'webGpu',
      supported: hasWebGpu,
      api: 'navigator.gpu',
      caniuseUrl: 'https://caniuse.com/webgpu',
    },
    {
      id: 'builtInAi',
      supported: hasBuiltInAi,
      api: 'LanguageModel',
      caniuseUrl: 'https://caniuse.com/?search=LanguageModel',
    },
    {
      id: 'webMcp',
      supported: hasWebMcp,
      api: 'navigator.modelContext',
      caniuseUrl: 'https://caniuse.com/?search=modelContext',
    },
  ]

  const unsupportedCount = items.filter((item) => !item.supported).length
  const level: BrowserSupportLevel = unsupportedCount === 0 ? 'ready' : !hasDirectoryPicker || !hasIndexedDB ? 'unsupported' : 'limited'

  return {
    ready: true,
    level,
    browserLabel: detectBrowserLabel(ua),
    contextLabel,
    secureContext,
    unsupportedCount,
    items,
    optionalItems,
  }
}

export function resolveCapabilitiesForDebugMode(mode: CanIUseDebugMode): BrowserCapabilitiesReport {
  switch (mode) {
    case 'observer-unsupported':
      return detectBrowserCapabilities({
        userAgent: 'Mozilla/5.0 Chrome/128.0.0.0 Safari/537.36',
        isSecureContext: true,
        hasDirectoryPicker: true,
        hasFileSystemObserver: false,
        hasIndexedDB: true,
        hasWebCrypto: true,
        hasClipboardWrite: true,
        hasWebGpu: true,
        hasBuiltInAi: false,
        hasWebMcp: false,
      })
    case 'browser-unsupported':
      return detectBrowserCapabilities({
        userAgent: 'Mozilla/5.0 Firefox/133.0',
        isSecureContext: true,
        hasDirectoryPicker: false,
        hasFileSystemObserver: false,
        hasIndexedDB: true,
        hasWebCrypto: true,
        hasClipboardWrite: true,
        hasWebGpu: false,
        hasBuiltInAi: false,
        hasWebMcp: false,
      })
    case 'insecure-http':
      return detectBrowserCapabilities({
        userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
        isSecureContext: false,
        hostname: '192.168.1.20',
        protocol: 'http:',
        hasDirectoryPicker: false,
        hasFileSystemObserver: false,
        hasIndexedDB: true,
        hasWebCrypto: false,
        hasClipboardWrite: false,
        hasWebGpu: false,
        hasBuiltInAi: false,
        hasWebMcp: false,
      })
    default:
      return detectBrowserCapabilities()
  }
}

const EMPTY_REPORT: BrowserCapabilitiesReport = {
  ready: false,
  level: 'ready',
  browserLabel: 'Browser',
  contextLabel: 'localhost',
  secureContext: true,
  unsupportedCount: 0,
  items: [],
  optionalItems: [],
}

export function useBrowserCapabilities(): BrowserCapabilitiesReport {
  const mode = useCanIUseDebugMode()
  const [report, setReport] = useState<BrowserCapabilitiesReport>(EMPTY_REPORT)

  useEffect(() => {
    setReport(resolveCapabilitiesForDebugMode(mode))
  }, [mode])

  return report
}
