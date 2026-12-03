import fs from 'node:fs'
import path from 'node:path'

import { POST } from '@/app/api/reveal/route.server'
import * as diskOps from '@/services/disk-ops'

jest.mock('@/services/disk-ops', () => ({
  requireDisk: jest.fn(() => null),
  openInFinder: jest.fn(async () => {}),
  revealInFinder: jest.fn(async () => {}),
}))

const ctx = { params: Promise.resolve({}) }
const LOCAL_HEADERS = {
  'Content-Type': 'application/json',
  host: 'localhost:3000',
  origin: 'http://localhost:3000',
  referer: 'http://localhost:3000/local/git/demo',
  'sec-fetch-site': 'same-origin',
}

describe('POST /api/reveal', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(diskOps.requireDisk as jest.Mock).mockReturnValue(null)
  })

  it('rejects Edge-mode and missing-Referer requests with 403', async () => {
    const edgeReq = new Request('http://localhost:3000/api/reveal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        referer: 'http://localhost:3000/git/demo',
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({ path: '/tmp' }),
    })
    expect((await POST(edgeReq, ctx)).status).toBe(403)

    const noRefererReq = new Request('http://localhost:3000/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', host: 'localhost:3000', origin: 'http://localhost:3000' },
      body: JSON.stringify({ path: '/tmp' }),
    })
    expect((await POST(noRefererReq, ctx)).status).toBe(403)
  })

  it('returns 400 when path is missing', async () => {
    const req = new Request('http://localhost:3000/api/reveal', {
      method: 'POST',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({}),
    })
    const res = await POST(req, ctx)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error.message).toContain('缺少路径参数')
  })

  it('returns 404 when requested path does not exist', async () => {
    const req = new Request('http://localhost:3000/api/reveal', {
      method: 'POST',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({ path: '/non/existent/path/for/sure' }),
    })
    const res = await POST(req, ctx)
    expect(res.status).toBe(404)
    const json = await res.json()
    expect(json.error.message).toContain('路径不存在')
  })

  it('calls openInFinder when opening an existing directory', async () => {
    const tmpDir = fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'reveal-test-dir-'))
    try {
      const req = new Request('http://localhost:3000/api/reveal', {
        method: 'POST',
        headers: LOCAL_HEADERS,
        body: JSON.stringify({ path: tmpDir }),
      })
      const res = await POST(req, ctx)
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.ok).toBe(true)
      expect(json.path).toBe(tmpDir)
      expect(diskOps.openInFinder).toHaveBeenCalledWith(tmpDir)
      expect(diskOps.revealInFinder).not.toHaveBeenCalled()
    } finally {
      fs.rmdirSync(tmpDir)
    }
  })

  it('calls revealInFinder when opening an existing file', async () => {
    const tmpFile = path.join(fs.realpathSync('/tmp'), `reveal-test-file-${Date.now()}.txt`)
    fs.writeFileSync(tmpFile, 'test')
    try {
      const req = new Request('http://localhost:3000/api/reveal', {
        method: 'POST',
        headers: LOCAL_HEADERS,
        body: JSON.stringify({ path: tmpFile }),
      })
      const res = await POST(req, ctx)
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.ok).toBe(true)
      expect(json.path).toBe(tmpFile)
      expect(diskOps.revealInFinder).toHaveBeenCalledWith(tmpFile)
      expect(diskOps.openInFinder).not.toHaveBeenCalled()
    } finally {
      fs.unlinkSync(tmpFile)
    }
  })
})
