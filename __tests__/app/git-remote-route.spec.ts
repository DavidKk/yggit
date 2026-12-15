import { POST } from '@/app/api/git/remote/route'
import * as remotesService from '@/services/git/remotes'

const LOCAL_HEADERS = {
  origin: 'http://localhost',
  referer: 'http://localhost/local/git',
  'sec-fetch-site': 'same-origin',
}

describe('POST /api/git/remote upstream actions', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('handles setUpstream and unsetUpstream actions cleanly and validates required branch', async () => {
    const setSpy = jest.spyOn(remotesService, 'gitSetUpstream').mockResolvedValue({ ok: true, message: 'set ok' })
    const unsetSpy = jest.spyOn(remotesService, 'gitUnsetUpstream').mockResolvedValue({ ok: true, message: 'unset ok' })

    const setReq = new Request('http://localhost/api/git/remote', {
      method: 'POST',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({ repo: '/repos/demo', action: 'setUpstream', branch: 'feat/demo', upstream: 'origin/feat/demo' }),
    })
    const setRes = await POST(setReq as never, {} as never)
    expect(setRes.status).toBe(200)
    expect(setSpy).toHaveBeenCalledWith('/repos/demo', 'feat/demo', 'origin/feat/demo')

    const unsetReq = new Request('http://localhost/api/git/remote', {
      method: 'POST',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({ repo: '/repos/demo', action: 'unsetUpstream', branch: 'feat/demo' }),
    })
    const unsetRes = await POST(unsetReq as never, {} as never)
    expect(unsetRes.status).toBe(200)
    expect(unsetSpy).toHaveBeenCalledWith('/repos/demo', 'feat/demo')

    const badReq = new Request('http://localhost/api/git/remote', {
      method: 'POST',
      headers: LOCAL_HEADERS,
      body: JSON.stringify({ repo: '/repos/demo', action: 'unsetUpstream', branch: '' }),
    })
    const badRes = await POST(badReq as never, {} as never)
    expect(badRes.status).toBe(400)
  })
})
