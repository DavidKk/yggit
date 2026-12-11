/** @jest-environment jsdom */
import fs from 'node:fs'
import path from 'node:path'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Modal } from '@/components/sk/Modal'
import { UndoToastProvider, useUndoToast } from '@/components/undo-toast/UndoToastProvider'

function ToastTrigger() {
  const notify = useNotification()
  const { showUndo } = useUndoToast()
  return (
    <div>
      <button type="button" onClick={() => notify.error('Modal error toast')}>
        trigger-notify
      </button>
      <button type="button" onClick={() => showUndo({ message: 'Undo toast', onUndo: () => {} })}>
        trigger-undo
      </button>
    </div>
  )
}

describe('unified overlay z-index scale', () => {
  let host: HTMLDivElement
  let portal: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    portal = document.createElement('div')
    document.body.append(host, portal)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    portal.remove()
  })

  it('defines monotonic CSS tokens in palette.css and matching utilities in globals.css with toast highest', () => {
    const paletteCss = fs.readFileSync(path.join(process.cwd(), 'styles/palette.css'), 'utf8')
    const globalsCss = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8')

    const readToken = (name: string) => {
      const match = paletteCss.match(new RegExp(`${name}:\\s*(\\d+)\\s*;`))
      if (!match) throw new Error(`Missing CSS token ${name} in styles/palette.css`)
      return Number(match[1])
    }

    const floating = readToken('--z-floating')
    const popover = readToken('--z-popover')
    const modal = readToken('--z-modal')
    const modalPopover = readToken('--z-modal-popover')
    const tooltip = readToken('--z-tooltip')
    const contextMenu = readToken('--z-context-menu')
    const contextSubmenu = readToken('--z-context-submenu')
    const toast = readToken('--z-toast')

    expect(floating).toBeLessThan(popover)
    expect(popover).toBeLessThan(modal)
    expect(modal).toBeLessThan(modalPopover)
    expect(modalPopover).toBeLessThan(tooltip)
    expect(tooltip).toBeLessThan(contextMenu)
    expect(contextMenu).toBeLessThan(contextSubmenu)
    expect(contextSubmenu).toBeLessThan(toast)

    for (const token of ['floating', 'popover', 'modal', 'modal-popover', 'tooltip', 'context-menu', 'context-submenu', 'toast']) {
      expect(globalsCss).toMatch(new RegExp(`@utility\\s+z-${token}\\s*\\{\\s*z-index:\\s*var\\(--z-${token}\\);\\s*\\}`))
    }
  })

  it('renders notification and undo toasts with z-toast above Modal z-modal', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider portalContainer={portal}>
          <UndoToastProvider>
            <ToastTrigger />
            <Modal open title="Cleanup" onClose={() => {}} portalContainer={portal}>
              <div>modal-body</div>
            </Modal>
          </UndoToastProvider>
        </NotificationProvider>
      )
    })

    const notifyBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'trigger-notify')!
    const undoBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'trigger-undo')!
    act(() => {
      notifyBtn.click()
      undoBtn.click()
    })

    const modalWrapper = portal.querySelector('[role="presentation"]')
    const notificationHost = portal.querySelector('.z-toast')
    const undoWrapper = document.body.querySelector('.z-toast')

    expect(modalWrapper?.className).toContain('z-modal')
    expect(notificationHost?.className).toContain('z-toast')
    expect(undoWrapper?.className).toContain('z-toast')
  })
})
