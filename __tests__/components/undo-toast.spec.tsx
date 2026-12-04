/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { UndoToastProvider, UndoToastViewport, useUndoToast } from '@/components/undo-toast/UndoToastProvider'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => translateForLocale('zh'),
}))

function TestUndoHarness({ onUndo, position }: { onUndo: () => void; position?: 'top' | 'bottom' }) {
  const { showUndo } = useUndoToast()
  return (
    <div className="flex flex-row">
      <div data-testid="main-workspace" className="relative flex-1">
        <button
          type="button"
          onClick={() =>
            showUndo({
              message: '已归档会话「测试」',
              undoLabel: '撤销',
              durationMs: 5000,
              position,
              onUndo,
            })
          }
        >
          触发归档
        </button>
        <button
          type="button"
          onClick={() =>
            showUndo({
              message: '底部撤销提示',
              undoLabel: '撤销',
              durationMs: 5000,
              position: 'bottom',
              onUndo,
            })
          }
        >
          触发底部撤销
        </button>
        <UndoToastViewport />
      </div>
      <aside data-testid="right-sidebar" data-agent-sidebar="">
        Yggi Sidebar
      </aside>
    </div>
  )
}

describe('Shared centered UndoToastProvider and UndoToastViewport', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('mounts inside non-sidebar viewport with single-line text, text Undo button, and close icon', async () => {
    const onUndo = jest.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      await act(async () => {
        root.render(
          <UndoToastProvider>
            <TestUndoHarness onUndo={onUndo} />
          </UndoToastProvider>
        )
      })

      const trigger = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '触发归档')
      await act(async () => {
        trigger?.click()
      })

      const viewport = host.querySelector('[data-testid="undo-toast-viewport"]')
      const sidebar = host.querySelector('[data-testid="right-sidebar"]')
      const toast = viewport?.querySelector('[data-testid="undo-toast"]')

      expect(toast).toBeTruthy()
      expect(viewport?.getAttribute('data-position')).toBe('top')
      expect(viewport?.className).toContain('top-14')
      expect(toast?.getAttribute('data-placement')).toBe('top')
      expect(sidebar?.contains(toast ?? null)).toBe(false)
      expect(toast?.textContent).toContain('已归档会话「测试」')
      expect(toast?.textContent).toContain('撤销')

      // Optional bottom placement remains supported
      const bottomTrigger = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '触发底部撤销')
      await act(async () => {
        bottomTrigger?.click()
      })
      expect(viewport?.getAttribute('data-position')).toBe('bottom')
      expect(viewport?.className).toContain('bottom-20')
      expect(viewport?.querySelector('[data-testid="undo-toast"]')?.getAttribute('data-placement')).toBe('bottom')

      // Switch back to default top undo before testing actions
      await act(async () => {
        trigger?.click()
      })
      expect(viewport?.getAttribute('data-position')).toBe('top')

      const closeBtn = toast?.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')
      expect(closeBtn).toBeTruthy()

      const undoBtn = Array.from(toast?.querySelectorAll('button') ?? []).find((b) => b.textContent === '撤销')
      expect(undoBtn).toBeTruthy()

      await act(async () => {
        undoBtn?.click()
      })
      expect(onUndo).toHaveBeenCalledTimes(1)
      expect(host.querySelector('[data-testid="undo-toast"]')).toBeNull()

      // Re-open and close via trailing close icon
      await act(async () => {
        trigger?.click()
      })
      expect(host.querySelector('[data-testid="undo-toast"]')).toBeTruthy()
      const closeBtn2 = host.querySelector<HTMLButtonElement>('[data-testid="undo-toast"] button[aria-label="关闭"]')
      await act(async () => {
        closeBtn2?.click()
      })
      expect(host.querySelector('[data-testid="undo-toast"]')).toBeNull()

      // Re-open and verify auto-dismiss after duration
      await act(async () => {
        trigger?.click()
      })
      expect(host.querySelector('[data-testid="undo-toast"]')).toBeTruthy()
      await act(async () => {
        jest.advanceTimersByTime(5000)
      })
      expect(host.querySelector('[data-testid="undo-toast"]')).toBeNull()
    } finally {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    }
  })
})
