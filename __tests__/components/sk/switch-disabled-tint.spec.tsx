/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { Switch, SwitchToggle } from '@/components/sk'

describe('SwitchToggle & Switch disabled accent tint', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('preserves muted accent tint (never neutral --ink-soft gray) when checked and disabled', async () => {
    const onChange = jest.fn()
    await act(async () => {
      root.render(<SwitchToggle checked disabled onCheckedChange={onChange} aria-label="Active Admin" />)
    })

    const btn = host.querySelector('button[role="switch"]') as HTMLButtonElement
    expect(btn).not.toBeNull()
    expect(btn.disabled).toBe(true)
    expect(btn.getAttribute('aria-checked')).toBe('true')
    expect(btn.className).toContain('disabled:bg-[color-mix(in_oklab,var(--accent)_48%,var(--panel))]')
    expect(btn.className).not.toContain('var(--ink-soft)')

    await act(async () => btn.click())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps neutral inset style when unchecked and disabled, and avoids double-dimming inside labeled Switch', async () => {
    const onChange = jest.fn()
    await act(async () => {
      root.render(
        <div>
          <SwitchToggle checked={false} disabled onCheckedChange={onChange} aria-label="Disabled Off" />
          <Switch checked disabled label="Locked Feature" onCheckedChange={onChange} />
        </div>
      )
    })

    const switches = host.querySelectorAll('button[role="switch"]')
    expect(switches[0]?.className).toContain('bg-[var(--inset)]')
    expect(switches[0]?.className).not.toContain('disabled:opacity-100')
    expect(switches[1]?.className).toContain('disabled:bg-[color-mix(in_oklab,var(--accent)_48%,var(--panel))]')
  })
})
