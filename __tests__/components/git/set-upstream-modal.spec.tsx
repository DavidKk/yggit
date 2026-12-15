/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { SetUpstreamModal } from '@/components/git/GitRemoteModal'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) => {
    if (params) {
      return `${key}:${JSON.stringify(params)}`
    }
    return key
  },
}))

jest.mock('@/components/sk', () => ({
  Button: ({ children, ...props }: React.ComponentProps<'button'>) => <button {...props}>{children}</button>,
  TextInput: (props: React.ComponentProps<'input'>) => <input {...props} />,
  Modal: ({ open, title, description, children }: { open: boolean; title?: string; description?: React.ReactNode; children?: React.ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {description ? <p>{description}</p> : null}
        {children}
      </div>
    ) : null,
}))

describe('SetUpstreamModal', () => {
  let root: Root
  let host: HTMLDivElement

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('omits unset action when no upstream exists and submits normalized upstream', async () => {
    const onSubmit = jest.fn(async () => {})
    const onUnset = jest.fn(async () => {})
    const onClose = jest.fn()

    await act(async () => {
      root.render(<SetUpstreamModal open branch="feat/JZY-3420/demo" availableRemotes={['origin']} onClose={onClose} onSubmit={onSubmit} onUnset={onUnset} />)
    })

    const input = host.querySelector('#set-upstream-input') as HTMLInputElement
    expect(input.value).toBe('origin/feat/JZY-3420/demo')
    expect(host.querySelector('[data-testid="unset-upstream-btn"]')).toBeNull()

    const form = host.querySelector('form')!
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(onSubmit).toHaveBeenCalledWith('feat/JZY-3420/demo', 'origin/feat/JZY-3420/demo')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('displays currentUpstream hint and triggers onUnset when unbinding an existing upstream like origin/master', async () => {
    const onSubmit = jest.fn(async () => {})
    const onUnset = jest.fn(async () => {})
    const onClose = jest.fn()

    await act(async () => {
      root.render(
        <SetUpstreamModal open branch="feat/JZY-3420/demo" currentUpstream="origin/master" availableRemotes={['origin']} onClose={onClose} onSubmit={onSubmit} onUnset={onUnset} />
      )
    })

    expect(host.textContent).toContain('origin/master')
    const unsetBtn = host.querySelector('[data-testid="unset-upstream-btn"]') as HTMLButtonElement | null
    expect(unsetBtn).not.toBeNull()

    await act(async () => {
      unsetBtn?.click()
    })

    expect(onUnset).toHaveBeenCalledWith('feat/JZY-3420/demo')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
