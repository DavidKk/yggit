/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { useNotification } from '@/components/notification/useNotification'

function Harness() {
  const notify = useNotification()
  return (
    <div>
      <button type="button" onClick={() => notify.error('Failed to push\nremote rejected')}>
        trigger-error
      </button>
      <button type="button" onClick={() => notify.success('Push completed')}>
        trigger-success
      </button>
      <button type="button" onClick={() => notify.warning('Warning summary\nmore details')}>
        trigger-warning
      </button>
    </div>
  )
}

function clickButtonByText(container: ParentNode, text: string) {
  const btn = Array.from(container.querySelectorAll('button')).find((el) => el.textContent?.includes(text))
  if (!btn) throw new Error(`Button "${text}" not found`)
  act(() => {
    btn.click()
  })
}

describe('NotificationProvider', () => {
  let host: HTMLDivElement
  let portal: HTMLDivElement
  let root: Root

  beforeEach(() => {
    jest.useFakeTimers()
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
    jest.useRealTimers()
  })

  it('keeps error notifications visible until explicitly closed by the user', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider portalContainer={portal}>
          <Harness />
        </NotificationProvider>
      )
    })

    clickButtonByText(host, 'trigger-error')
    const alert = portal.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('Failed to push')

    // Advancing well beyond normal toast durations must not auto-dismiss error notifications.
    await act(async () => {
      jest.advanceTimersByTime(60_000)
    })
    expect(portal.querySelector('[role="alert"]')?.textContent).toContain('Failed to push')

    // Subsequent success toasts must not evict an unclosed error toast.
    for (let i = 0; i < 4; i += 1) {
      clickButtonByText(host, 'trigger-success')
    }
    expect(portal.querySelector('[role="alert"]')?.textContent).toContain('Failed to push')

    const closeBtn = portal.querySelector('[role="alert"] button[aria-label="关闭通知"]') as HTMLButtonElement | null
    expect(closeBtn).not.toBeNull()
    act(() => {
      closeBtn?.click()
    })
    expect(portal.querySelector('[role="alert"]')).toBeNull()
  })

  it('auto-dismisses success notifications unless expanded details are pinned open', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider portalContainer={portal}>
          <Harness />
        </NotificationProvider>
      )
    })

    clickButtonByText(host, 'trigger-success')
    expect(portal.textContent).toContain('Push completed')
    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    expect(portal.textContent).not.toContain('Push completed')

    clickButtonByText(host, 'trigger-warning')
    clickButtonByText(portal, '查看详情')
    await act(async () => {
      jest.advanceTimersByTime(60_000)
    })
    expect(portal.textContent).toContain('Warning summary')
    expect(portal.textContent).toContain('more details')
  })
})
