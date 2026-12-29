/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AuthCredentialsForm } from '@/components/auth/AuthCredentialsForm'
import { NotificationProvider } from '@/components/notification/NotificationProvider'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockReplace = jest.fn()
const mockRefresh = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: (...args: unknown[]) => mockReplace(...args),
    refresh: (...args: unknown[]) => mockRefresh(...args),
  }),
}))

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/components/i18n/LocaleSwitcher', () => ({
  LocaleSwitcher: () => null,
}))

jest.mock('@/components/theme/ThemeSwitcher', () => ({
  ThemeSwitcher: () => null,
}))

jest.mock('@/components/team/TeamDebug', () => ({
  TeamDebug: () => null,
}))

describe('AuthCredentialsForm toast-only feedback & zero form reflow', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    mockReplace.mockReset()
    mockRefresh.mockReset()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    global.fetch = originalFetch
    jest.useRealTimers()
  })

  it('never inserts status/error nodes inside <form> while submitting and emits toasts for both failure and success', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, user: { id: 'u1', username: 'DavidJones' } }),
      }) as unknown as jest.Mock

    await act(async () => {
      root.render(
        <NotificationProvider>
          <AuthCredentialsForm mode="login" nextPath="/git" authEnabled passwordLoginAvailable />
        </NotificationProvider>
      )
    })

    const form = host.querySelector('form')!
    expect(form).not.toBeNull()
    const initialChildCount = form.children.length

    const userInput = host.querySelector<HTMLInputElement>('#yggit-auth-username')!
    const passInput = host.querySelector<HTMLInputElement>('#yggit-auth-password')!

    const setNativeValue = (el: HTMLInputElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(el, val)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }

    await act(async () => {
      setNativeValue(userInput, 'DavidJones')
      setNativeValue(passInput, 'wrong-pass')
    })

    // 1. Trigger failing submit: during anti-abuse cooldown, <form> child count must NOT change (no reflow!)
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(form.children.length).toBe(initialChildCount)
    expect(form.textContent).not.toContain('gitAgent.authLoginWaiting')

    await act(async () => {
      jest.advanceTimersByTime(2000)
      await Promise.resolve()
      await Promise.resolve()
    })

    // Form still has exact same child count; failure is shown via global Toast alert
    expect(form.children.length).toBe(initialChildCount)
    const alertToast = document.body.querySelector('[role="alert"]')
    expect(alertToast?.textContent).toContain('gitAgent.authInvalidCredentialsToast')

    // 2. Trigger succeeding submit: emits success Toast and redirects cleanly with zero form reflow
    await act(async () => {
      setNativeValue(passInput, 'correct-pass')
    })
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(form.children.length).toBe(initialChildCount)

    await act(async () => {
      jest.advanceTimersByTime(2000)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(form.children.length).toBe(initialChildCount)
    const statusToasts = Array.from(document.body.querySelectorAll('[role="status"]'))
    expect(statusToasts.some((el) => el.textContent?.includes('gitAgent.authLoginSuccessToast'))).toBe(true)
    expect(mockReplace).toHaveBeenCalledWith('/git')
  })
})
