/** @jest-environment jsdom */
import { syncApplyViewUrl } from '@/components/git/log-page/gitLogUtils'
import { LOCAL_WORKTREE_COOKIE_NAME, LOCAL_WORKTREE_STORAGE_KEY, readLocalWorktreePref, syncLocalWorktreePref } from '@/lib/git/local-worktree-pref'
import type { GitLogView } from '@/lib/git/types'

describe('local-worktree-pref machine-local worktree persistence', () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.cookie = `${LOCAL_WORKTREE_COOKIE_NAME}=; Path=/; Max-Age=0`
    window.history.replaceState(null, '', '/local/git/git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor')
  })

  it('persists secondary worktree in local cookie/storage while omitting ?wt= from shareable URL', () => {
    const worktrees = [
      { path: '/Users/dev/Develop/sl/sline-theme-editor', branch: 'master', current: false, head: '1111111' },
      { path: '/Users/dev/Develop/sl-feat/feat/JZY-3420/sline-theme-editor', branch: 'feat/JZY-3420/local-render-delayed-ready', current: true, head: '39e6fdc' },
    ]
    const secondaryView = {
      repo: '/Users/dev/Develop/sl-feat/feat/JZY-3420/sline-theme-editor',
      remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor.git',
      worktrees,
    } as unknown as GitLogView

    syncApplyViewUrl({
      next: secondaryView,
      projects: [],
      isRepoSwitch: false,
      selectedHash: '39e6fdc2846e7a6e69ecd6366ed24bdb757470f8',
    })

    // Shareable address bar must NOT contain machine-local ?wt= path
    expect(window.location.search).not.toContain('wt=')
    expect(window.location.pathname).toBe('/local/git/git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor/commit/39e6fdc2846e7a6e69ecd6366ed24bdb757470f8')

    // Local storage & cookie record the active secondary worktree for SSR refresh restoration
    const rawStorage = window.localStorage.getItem(LOCAL_WORKTREE_STORAGE_KEY)
    expect(readLocalWorktreePref(rawStorage, ['git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor'])).toBe(
      '/Users/dev/Develop/sl-feat/feat/JZY-3420/sline-theme-editor'
    )
    const cookieVal = document.cookie
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(`${LOCAL_WORKTREE_COOKIE_NAME}=`))
      ?.slice(`${LOCAL_WORKTREE_COOKIE_NAME}=`.length)
    expect(readLocalWorktreePref(cookieVal, ['https://git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor.git'])).toBe(
      '/Users/dev/Develop/sl-feat/feat/JZY-3420/sline-theme-editor'
    )

    // Switching back to the main worktree clears the persisted override
    syncLocalWorktreePref({
      repo: '/Users/dev/Develop/sl/sline-theme-editor',
      remoteUrl: secondaryView.remoteUrl,
      worktrees,
    })
    expect(window.localStorage.getItem(LOCAL_WORKTREE_STORAGE_KEY)).toBeNull()
    expect(readLocalWorktreePref(document.cookie, ['git.inshopline.com/shopline/center-1/website/frontend/sline-theme-editor'])).toBeUndefined()
  })

  it('does not persist local worktree overrides in pure-browser edge mode', () => {
    window.history.replaceState(null, '', '/git/github/org/repo')
    syncLocalWorktreePref({
      repo: '/tmp/wt-1',
      remoteUrl: 'https://github.com/org/repo.git',
      worktrees: [{ path: '/repo/main' }, { path: '/tmp/wt-1' }],
    })
    expect(window.localStorage.getItem(LOCAL_WORKTREE_STORAGE_KEY)).toBeNull()
    expect(document.cookie).not.toContain(LOCAL_WORKTREE_COOKIE_NAME)
  })
})
