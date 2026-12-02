/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { SidebarRow } from '@/components/git/sidebar/SidebarRow'

describe('SidebarRow set-upstream cloud icon tooltip', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: jest.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })),
    })
  })

  it('shows a Tooltip on pointer hover for the set-upstream cloud button', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const onSetUpstream = jest.fn()

    try {
      await act(async () => {
        root.render(<SidebarRow label="rollouts.r1" branchName="feature/JZY-3093/rollouts.r1" current active kind="local" onSetUpstream={onSetUpstream} onClick={jest.fn()} />)
      })

      const cloudBtn = host.querySelector<HTMLButtonElement>('button[aria-label]')!
      expect(cloudBtn).not.toBeNull()

      await act(async () => {
        cloudBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        cloudBtn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
      })

      const tooltip = document.body.querySelector('[role="tooltip"]')
      expect(tooltip).not.toBeNull()
      expect(tooltip?.textContent).toBeTruthy()

      await act(async () => {
        cloudBtn.click()
      })
      expect(onSetUpstream).toHaveBeenCalledTimes(1)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
