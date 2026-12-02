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

  it('auto-dismisses toasts without details or unexpanded details after 3s', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider portalContainer={portal}>
          <Harness />
        </NotificationProvider>
      )
    })

    // 1. Toast without details closes after 3000ms
    clickButtonByText(host, 'trigger-success')
    expect(portal.textContent).toContain('Push completed')
    await act(async () => {
      jest.advanceTimersByTime(2999)
    })
    expect(portal.textContent).toContain('Push completed')
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    expect(portal.textContent).not.toContain('Push completed')

    // 2. Error toast with collapsed details also auto-closes after 3000ms when not expanded/hovered
    clickButtonByText(host, 'trigger-error')
    expect(portal.querySelector('[role="alert"]')?.textContent).toContain('Failed to push')
    await act(async () => {
      jest.advanceTimersByTime(2999)
    })
    expect(portal.querySelector('[role="alert"]')).not.toBeNull()
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    expect(portal.querySelector('[role="alert"]')).toBeNull()
  })

  it('pauses auto-dismiss while hovered and closes 3s after mouse leaves', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider portalContainer={portal}>
          <Harness />
        </NotificationProvider>
      )
    })

    clickButtonByText(host, 'trigger-success')
    const toast = portal.querySelector('[role="status"]') as HTMLElement | null
    expect(toast).not.toBeNull()

    await act(async () => {
      jest.advanceTimersByTime(2000)
    })

    // Hovering pauses the 3s countdown
    await act(async () => {
      toast!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    await act(async () => {
      jest.advanceTimersByTime(10_000)
    })
    expect(portal.textContent).toContain('Push completed')

    // Leaving resets the countdown to 3000ms
    await act(async () => {
      toast!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    })
    await act(async () => {
      jest.advanceTimersByTime(2999)
    })
    expect(portal.textContent).toContain('Push completed')
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    expect(portal.textContent).not.toContain('Push completed')
  })

  it('keeps toast open while expanded details are open and closes 3s after collapsing', async () => {
    await act(async () => {
      root.render(
        <NotificationProvider portalContainer={portal}>
          <Harness />
        </NotificationProvider>
      )
    })

    clickButtonByText(host, 'trigger-warning')
    clickButtonByText(portal, '查看详情')
    await act(async () => {
      jest.advanceTimersByTime(60_000)
    })
    expect(portal.textContent).toContain('Warning summary')
    expect(portal.textContent).toContain('more details')

    clickButtonByText(portal, '收起详情')
    await act(async () => {
      jest.advanceTimersByTime(2999)
    })
    expect(portal.textContent).toContain('Warning summary')
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    expect(portal.textContent).not.toContain('Warning summary')
  })
})
