/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { CanIUseBadge } from '@/components/layout/CanIUseBadge'
import { detectBrowserCapabilities, detectBrowserLabel, setCanIUseDebugMode } from '@/lib/browser/capabilities'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  setCanIUseDebugMode('real')
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  setCanIUseDebugMode('real')
  window.history.replaceState(null, '', '/')
  host.remove()
})

describe('Browser capability detection & CanIUseBadge', () => {
  it('parses browser labels and detects unsupported modern Edge APIs', () => {
    expect(detectBrowserLabel('Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')).toBe('Edge 131')
    expect(detectBrowserLabel('Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36')).toBe('Chrome 130')
    expect(detectBrowserLabel('Mozilla/5.0 Firefox/133.0')).toBe('Firefox 133')
    expect(detectBrowserLabel('Mozilla/5.0 Version/18.1 Safari/605.1.15')).toBe('Safari 18.1')

    const partial = detectBrowserCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36',
      isSecureContext: true,
      hostname: 'localhost',
      protocol: 'http:',
      hasDirectoryPicker: true,
      hasFileSystemObserver: false,
      hasIndexedDB: true,
      hasWebCrypto: true,
      hasClipboardWrite: true,
      hasWebGpu: true,
      hasBuiltInAi: false,
      hasWebMcp: false,
    })
    expect(partial.browserLabel).toBe('Chrome 126')
    expect(partial.contextLabel).toBe('localhost')
    expect(partial.level).toBe('limited')
    expect(partial.unsupportedCount).toBe(1)
    expect(partial.items.find((i) => i.id === 'fileSystemAccess')?.caniuseUrl).toBe('https://caniuse.com/?search=showDirectoryPicker')
    expect(partial.items.find((i) => i.id === 'fileSystemObserver')?.supported).toBe(false)
    expect(partial.items.find((i) => i.id === 'fileSystemObserver')?.api).toBe('FileSystemObserver')
    expect(partial.items.find((i) => i.id === 'fileSystemObserver')?.caniuseUrl).toBe('https://caniuse.com/?search=FileSystemObserver')
    expect(partial.items.find((i) => i.id === 'webCrypto')?.api).toBe('crypto.subtle')
    expect(partial.optionalItems.find((i) => i.id === 'webGpu')?.supported).toBe(true)
    expect(partial.optionalItems.find((i) => i.id === 'webGpu')?.caniuseUrl).toBe('https://caniuse.com/?search=webgpu')
    expect(partial.optionalItems.find((i) => i.id === 'builtInAi')?.caniuseUrl).toBe('https://developer.chrome.com/docs/ai/prompt-api')
    expect(partial.optionalItems.find((i) => i.id === 'webMcp')?.supported).toBe(false)
    expect(partial.optionalItems.find((i) => i.id === 'webMcp')?.caniuseUrl).toBe('https://developer.chrome.com/blog/webmcp-epp')

    const remoteHttps = detectBrowserCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
      isSecureContext: true,
      hostname: 'yggdrasil.dev',
      protocol: 'https:',
      hasDirectoryPicker: true,
      hasFileSystemObserver: true,
      hasIndexedDB: true,
      hasWebCrypto: true,
      hasClipboardWrite: true,
    })
    expect(remoteHttps.contextLabel).toBe('HTTPS')

    const unsupported = detectBrowserCapabilities({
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
    expect(unsupported.level).toBe('unsupported')
    expect(unsupported.unsupportedCount).toBe(2)

    const full = detectBrowserCapabilities({
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
      isSecureContext: true,
      hasDirectoryPicker: true,
      hasFileSystemObserver: true,
      hasIndexedDB: true,
      hasWebCrypto: true,
      hasClipboardWrite: true,
      hasWebGpu: true,
      hasBuiltInAi: true,
      hasWebMcp: true,
    })
    expect(full.level).toBe('ready')
    expect(full.unsupportedCount).toBe(0)
    expect(full.optionalItems.every((item) => item.supported)).toBe(true)
  })

  it('renders CanIUse trigger badge and opens dropdown listing capability status', async () => {
    await act(async () => {
      root.render(<CanIUseBadge compact />)
    })

    const trigger = host.querySelector('[data-testid="caniuse-trigger"]') as HTMLButtonElement
    expect(trigger).not.toBeNull()
    expect(trigger.textContent).toContain('git.caniuse.status')

    await act(async () => {
      trigger.click()
    })

    const popup = document.body.querySelector('[role="dialog"]')
    expect(popup).not.toBeNull()
    expect(popup?.textContent).toContain('git.caniuse.title')
    expect(popup?.textContent).toContain('git.caniuse.coreTitle')
    expect(popup?.textContent).toContain('git.caniuse.fileSystemAccessLabel')
    expect(popup?.textContent).toContain('showDirectoryPicker')
    expect(popup?.textContent).toContain('git.caniuse.fileSystemObserverLabel')
    expect(popup?.textContent).toContain('FileSystemObserver')
    expect(popup?.textContent).toContain('crypto.subtle')
    expect(popup?.textContent).toContain('clipboard.writeText')
    expect(popup?.textContent).not.toContain('showDirectoryPicker()')
    expect(popup?.textContent).not.toContain('clipboard.writeText()')
    expect(popup?.textContent).not.toContain('HTTPS / localhost')
    expect(popup?.textContent).not.toContain('Chrome / Edge')
    expect(popup?.textContent).toContain('git.caniuse.optionalTitle')
    expect(popup?.textContent).toContain('git.caniuse.webGpuLabel')
    expect(popup?.textContent).toContain('git.caniuse.builtInAiLabel')
    expect(popup?.textContent).toContain('git.caniuse.webMcpLabel')

    // Debug override updates CanIUseBadge live across limited and unsupported states
    await act(async () => {
      setCanIUseDebugMode('observer-unsupported')
    })
    expect(trigger.textContent).toContain('git.caniuse.statusLimited')
    expect(trigger.textContent).toContain('1')
    expect(popup?.textContent).toContain('4/5 git.caniuse.statusLimited')

    await act(async () => {
      setCanIUseDebugMode('browser-unsupported')
    })
    expect(trigger.textContent).toContain('git.caniuse.statusUnsupported')
    expect(trigger.textContent).toContain('2')
    expect(popup?.textContent).toContain('Firefox 133')
    expect(popup?.textContent).toContain('3/5 git.caniuse.statusUnsupported')
    expect(popup?.textContent).toContain('0/3')
    expect(popup?.textContent).toContain('git.caniuse.fileSystemAccessHint')
    expect(popup?.textContent).toContain('git.caniuse.upgradeHint')

    await act(async () => {
      setCanIUseDebugMode('insecure-http')
    })
    expect(trigger.textContent).toContain('4')
    expect(popup?.textContent).toContain('git.caniuse.nonSecureContext')
  })

  it('hides CanIUseBadge completely in Local mode', async () => {
    window.history.replaceState(null, '', '/local/git')

    await act(async () => {
      root.render(<CanIUseBadge compact />)
    })

    expect(host.querySelector('[data-testid="caniuse-trigger"]')).toBeNull()
    expect(host.innerHTML).toBe('')
  })
})
