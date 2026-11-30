/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { PasswordInput } from '@/components/sk/PasswordInput'

let root: Root
let host: HTMLDivElement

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

it('renders password type by default and toggles visibility on eye icon click', async () => {
  await act(async () => {
    root.render(<PasswordInput aria-label="Password" value="s3cr3t" onChange={jest.fn()} />)
  })

  const input = host.querySelector('input')!
  const toggleBtn = host.querySelector('button[type="button"]') as HTMLButtonElement
  expect(input.type).toBe('password')
  expect(toggleBtn.getAttribute('aria-pressed')).toBe('false')

  await act(async () => {
    toggleBtn.click()
  })
  expect(input.type).toBe('text')
  expect(toggleBtn.getAttribute('aria-pressed')).toBe('true')

  await act(async () => {
    toggleBtn.click()
  })
  expect(input.type).toBe('password')
  expect(toggleBtn.getAttribute('aria-pressed')).toBe('false')
})

it('forces input type back to password before ancestor form submit runs', async () => {
  let observedTypeDuringSubmit = ''
  await act(async () => {
    root.render(
      <form
        onSubmit={(e) => {
          e.preventDefault()
          observedTypeDuringSubmit = e.currentTarget.querySelector('input')!.type
        }}
      >
        <PasswordInput aria-label="Password" value="s3cr3t" onChange={jest.fn()} />
        <button type="submit">Submit</button>
      </form>
    )
  })

  const input = host.querySelector('input')!
  const toggleBtn = host.querySelector('button[type="button"]') as HTMLButtonElement
  const form = host.querySelector('form')!

  await act(async () => {
    toggleBtn.click()
  })
  expect(input.type).toBe('text')

  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })

  expect(observedTypeDuringSubmit).toBe('password')
  expect(input.type).toBe('password')
  expect(toggleBtn.getAttribute('aria-pressed')).toBe('false')
})

it('masks plaintext when disabled becomes true', async () => {
  await act(async () => {
    root.render(<PasswordInput aria-label="Password" value="s3cr3t" onChange={jest.fn()} />)
  })

  const input = host.querySelector('input')!
  const toggleBtn = host.querySelector('button[type="button"]') as HTMLButtonElement

  await act(async () => {
    toggleBtn.click()
  })
  expect(input.type).toBe('text')

  await act(async () => {
    root.render(<PasswordInput aria-label="Password" value="s3cr3t" disabled onChange={jest.fn()} />)
  })
  expect(input.type).toBe('password')
})
