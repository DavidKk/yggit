/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { Button } from '@/components/sk'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Button & Spinner color inheritance', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('uses currentColor inside Spinner instead of hardcoded emerald hex values', async () => {
    await act(async () => {
      root.render(
        <Button variant="fail" gradient loading>
          Delete
        </Button>
      )
    })

    const svg = host.querySelector('svg[role="status"]')
    expect(svg).not.toBeNull()
    const html = svg!.outerHTML
    expect(html).not.toMatch(/#(?:059669|10b981|2dd4bf|14b8a6)/i)
    expect(html).toContain('currentColor')
  })
})
