/** @jest-environment jsdom */
import { copyToClipboard } from '@/lib/clipboard'
import { buildBranchContextMenu, stripRemotePrefix } from '@/lib/git/branch-context-menu'
import { DEFAULT_CONTEXT_MENU_CONFIG, loadContextMenuConfig, saveContextMenuConfig } from '@/lib/git/context-menu-config'
import type { GitCommit } from '@/lib/git/types'

jest.mock('@/lib/clipboard', () => ({
  copyToClipboard: jest.fn().mockResolvedValue(true),
}))

describe('branch context menu & config', () => {
  const mockCommit: GitCommit = {
    hash: '3beed2f5b98ee099d1598aa6a59be65141d956cd',
    short: '3beed2f',
    subject: 'feat(git): add customizable context menu',
    author: 'DavidJones',
    date: '2026-11-17',
    parents: ['1234567'],
    refs: [],
  }

  beforeEach(() => {
    localStorage.clear()
  })

  describe('context-menu-config persistence', () => {
    it('returns default configuration when storage is empty', () => {
      const config = loadContextMenuConfig()
      expect(config.quickActions).toContain('checkout-branch')
      expect(config.quickActions).toContain('merge-branch')
      expect(config.quickActions).toContain('rebase-branch')
      expect(config.enabledGroups.copy).toBe(true)
      expect(config.enabledGroups.branch).toBe(true)
      expect(config.dangerConfirm).toBe(true)
      expect(config.hideUnavailableCapabilities).toBe(true)
      expect(config.agentActions.length).toBeGreaterThanOrEqual(1)
    })

    it('saves and reloads custom configuration', () => {
      const customConfig = {
        ...DEFAULT_CONTEXT_MENU_CONFIG,
        quickActions: ['copy-hash', 'checkout-branch'],
        dangerConfirm: false,
      }
      saveContextMenuConfig(customConfig)
      const loaded = loadContextMenuConfig()
      expect(loaded.quickActions).toEqual(['copy-hash', 'checkout-branch'])
      expect(loaded.dangerConfirm).toBe(false)
    })
  })

  describe('buildBranchContextMenu', () => {
    it('builds compact main menu with ~4-5 top entries', () => {
      const items = buildBranchContextMenu({
        branchName: 'feat/test',
        commit: mockCommit,
        repo: 'owner/repo',
        remoteUrl: 'https://github.com/owner/repo.git',
        hasWorktrees: true,
        isReadOnly: false,
        onCreateWorktree: jest.fn(),
        onOpenWorktree: jest.fn(),
        config: DEFAULT_CONTEXT_MENU_CONFIG,
      })

      // Pinned quick actions (checkout, merge, rebase, new) + Submenus (Branch, Commit, View, Copy, Worktree) + Remote + Quotes
      expect(items.length).toBeLessThanOrEqual(14)

      const quoteBranch = items.find((i) => i.key === 'quote-branch-to-agent')
      expect(quoteBranch).toBeDefined()

      const copyGroup = items.find((i) => i.key === 'menu-copy-group')
      expect(copyGroup).toBeDefined()
      expect(copyGroup?.children?.length).toBeGreaterThanOrEqual(4)

      const branchGroup = items.find((i) => i.key === 'menu-branch-group')
      expect(branchGroup).toBeDefined()
      expect(branchGroup?.children?.some((c) => c.key === 'checkout-branch')).toBe(true)
      expect(branchGroup?.children?.some((c) => c.key === 'delete-branch')).toBe(true)

      const worktreeGroup = items.find((i) => i.key === 'menu-worktree-group')
      expect(worktreeGroup).toBeDefined()

      const remoteItem = items.find((i) => i.key === 'open-remote-branch' || i.key === 'open-remote-commit')
      expect(remoteItem).toBeDefined()
    })

    it('groups quick actions and secondary submenus into clear classified categories', () => {
      const items = buildBranchContextMenu({
        target: 'commit',
        commit: mockCommit,
        branchName: 'hotfix/test',
        repo: 'owner/repo',
        remoteUrl: 'https://github.com/owner/repo.git',
        hasWorktrees: true,
        config: DEFAULT_CONTEXT_MENU_CONFIG,
      })

      // 1. Quick actions categories
      const checkoutItem = items.find((i) => i.key === 'checkout-branch')
      expect(checkoutItem).toBeDefined()

      const mergeItem = items.find((i) => i.key === 'merge-branch')
      expect(mergeItem).toBeDefined()
      expect(mergeItem?.dividerBefore).toBe(true)

      const quoteItem = items.find((i) => i.key === 'quote-commit-to-agent')
      expect(quoteItem).toBeDefined()
      expect(quoteItem?.dividerBefore).toBe(true)

      // 2. Secondary submenus categories
      const firstSecondary = items.find((i) => i.key === 'menu-branch-group')
      expect(firstSecondary).toBeDefined()
      expect(firstSecondary?.dividerBefore).toBe(true)

      const commitSubmenu = items.find((i) => i.key === 'menu-commit-group')
      expect(commitSubmenu?.dividerBefore).toBeFalsy()

      const copyGroup = items.find((i) => i.key === 'menu-copy-group')
      expect(copyGroup?.dividerBefore).toBe(true)

      // 3. Submenu internal grouping (e.g. Copy submenu)
      const copyChildren = copyGroup?.children || []
      expect(copyChildren.length).toBeGreaterThanOrEqual(5)
      // Commit metadata group (first)
      expect(copyChildren[0].key).toBe('copy-hash')
      expect(copyChildren[0].dividerBefore).toBeFalsy()

      // Branch info group has dividerBefore
      const copyBranch = copyChildren.find((c) => c.key === 'copy-branch')
      expect(copyBranch).toBeDefined()
      expect(copyBranch?.dividerBefore).toBe(true)

      // Share links group has dividerBefore
      const copyShare = copyChildren.find((c) => c.key === 'copy-share-link')
      expect(copyShare).toBeDefined()
      expect(copyShare?.dividerBefore).toBe(true)
    })

    it('opens remote web actions directly with Commit or Branch', () => {
      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null)
      const items = buildBranchContextMenu({
        target: 'commit',
        commit: mockCommit,
        branchName: 'feature/auth-login',
        repo: 'owner/repo',
        remoteUrl: 'git@github.com:owner/repo.git',
        config: DEFAULT_CONTEXT_MENU_CONFIG,
      })

      const commitItem = items.find((c) => c.key === 'open-remote-commit')
      expect(commitItem).toBeDefined()
      commitItem?.onSelect?.()
      expect(openSpy).toHaveBeenCalledWith(`https://github.com/owner/repo/commit/${mockCommit.hash}`, '_blank', 'noopener,noreferrer')
      openSpy.mockRestore()
    })

    it('places dangerous operations at the bottom of branch submenu without inline click-twice state', () => {
      const items = buildBranchContextMenu({
        branchName: 'feat/danger',
        commit: mockCommit,
        config: {
          ...DEFAULT_CONTEXT_MENU_CONFIG,
          dangerConfirm: true,
        },
      })

      const branchGroup = items.find((i) => i.key === 'menu-branch-group')
      const children = branchGroup?.children || []
      const deleteAction = children[children.length - 1]

      expect(deleteAction.key).toBe('delete-branch')
      expect(deleteAction.danger).toBe(true)
      expect(deleteAction).not.toHaveProperty('needsConfirm')
      expect(deleteAction).not.toHaveProperty('confirmText')
    })

    it('dynamically hides mutating operations in read-only mode', () => {
      const items = buildBranchContextMenu({
        branchName: 'feat/test',
        commit: mockCommit,
        isReadOnly: true,
        config: {
          ...DEFAULT_CONTEXT_MENU_CONFIG,
          hideUnavailableCapabilities: true,
        },
      })

      // Mutating branch group must be hidden in read-only mode
      const branchGroup = items.find((i) => i.key === 'menu-branch-group')
      expect(branchGroup).toBeUndefined()
    })

    it('dynamically hides worktree operations when worktrees are not supported', () => {
      const items = buildBranchContextMenu({
        branchName: 'feat/test',
        commit: mockCommit,
        hasWorktrees: false,
        config: {
          ...DEFAULT_CONTEXT_MENU_CONFIG,
          hideUnavailableCapabilities: true,
        },
      })

      const worktreeGroup = items.find((i) => i.key === 'menu-worktree-group')
      expect(worktreeGroup).toBeUndefined()
    })

    it('invokes onAgentPrompt with target repository, branch, and commit context', () => {
      const onAgentPrompt = jest.fn()
      const items = buildBranchContextMenu({
        branchName: 'feat/ai-test',
        commit: mockCommit,
        repo: 'owner/repo',
        config: {
          ...DEFAULT_CONTEXT_MENU_CONFIG,
          agentActions: [
            {
              id: 'custom-action',
              label: 'AI 总结变更',
              prompt: '总结改动要点',
              enabled: true,
            },
          ],
        },
        onAgentPrompt,
      })

      const agentGroup = items.find((i) => i.key === 'menu-agent-group')
      expect(agentGroup).toBeDefined()
      const customAction = agentGroup?.children?.find((c) => c.key === 'custom-action')
      expect(customAction).toBeDefined()

      customAction?.onSelect?.()
      expect(onAgentPrompt).toHaveBeenCalledWith(expect.stringContaining('feat/ai-test'))
      expect(onAgentPrompt).toHaveBeenCalledWith(expect.stringContaining('3beed2f'))
    })

    it('handles SOLO branch entry and toggles correctly', () => {
      const onSoloBranch = jest.fn()
      // Inactive solo mode
      const items = buildBranchContextMenu({
        branchName: 'feature/solo-test',
        commit: mockCommit,
        repo: 'owner/repo',
        config: DEFAULT_CONTEXT_MENU_CONFIG,
        soloBranch: null,
        onSoloBranch,
      })

      const soloItem = items.find((i) => i.key === 'solo-branch')
      expect(soloItem).toBeDefined()
      expect(soloItem?.label).toBe('Solo branch')
      expect(soloItem?.checked).toBe(false)

      soloItem?.onSelect?.()
      expect(onSoloBranch).toHaveBeenCalledWith('feature/solo-test', false)

      // Active solo mode on same branch
      const activeItems = buildBranchContextMenu({
        branchName: 'feature/solo-test',
        commit: mockCommit,
        repo: 'owner/repo',
        config: DEFAULT_CONTEXT_MENU_CONFIG,
        soloBranch: { kind: 'local', name: 'feature/solo-test' },
        onSoloBranch,
      })

      const activeSoloItem = activeItems.find((i) => i.key === 'solo-branch')
      expect(activeSoloItem).toBeDefined()
      expect(activeSoloItem?.label).toBe('Unsolo branch')
      expect(activeSoloItem?.checked).toBe(true)

      activeSoloItem?.onSelect?.()
      expect(onSoloBranch).toHaveBeenCalledWith(null, false)

      // Multi-branch additive solo mode (`soloBranches` + `onToggleSoloBranch`)
      const onToggleSoloBranch = jest.fn()
      const onClearAllSolo = jest.fn()
      const secondBranchMenu = buildBranchContextMenu({
        branchName: 'stg/normal',
        commit: mockCommit,
        repo: 'owner/repo',
        config: DEFAULT_CONTEXT_MENU_CONFIG,
        soloBranches: [{ kind: 'local', name: 'feature/solo-test' }],
        onSoloBranch: onClearAllSolo,
        onToggleSoloBranch,
      })

      const addSecondSoloItem = secondBranchMenu.find((i) => i.key === 'solo-branch')
      const exitAllFromSecond = secondBranchMenu.find((i) => i.key === 'exit-all-solo')
      expect(addSecondSoloItem?.checked).toBe(false)
      expect(exitAllFromSecond).toBeDefined()
      addSecondSoloItem?.onSelect?.()
      expect(onToggleSoloBranch).toHaveBeenCalledWith('stg/normal', false)
      exitAllFromSecond?.onSelect?.()
      expect(onClearAllSolo).toHaveBeenCalledWith(null)
    })

    describe('branch name copying & remote prefix handling', () => {
      it('correctly strips remote prefix while preserving multi-part category branches', () => {
        expect(stripRemotePrefix('origin/hotfix/section-renderer-v1.261121.2')).toBe('hotfix/section-renderer-v1.261121.2')
        expect(stripRemotePrefix('upstream/feature/JZY-3104/subscription-qrpc')).toBe('feature/JZY-3104/subscription-qrpc')
        expect(stripRemotePrefix('hotfix/section-renderer-v1.261121.2')).toBe('hotfix/section-renderer-v1.261121.2')
        expect(stripRemotePrefix('my-remote/hotfix/issue', ['my-remote'])).toBe('hotfix/issue')
        expect(stripRemotePrefix('origin/main')).toBe('main')
      })

      it('does NOT strip category prefixes for local branches', async () => {
        const items = buildBranchContextMenu({
          branchName: 'hotfix/section-renderer-v1.261121.2',
          commit: mockCommit,
          isRemote: false,
          config: DEFAULT_CONTEXT_MENU_CONFIG,
        })
        const copyGroup = items.find((i) => i.key === 'menu-copy-group')
        const copyBranch = copyGroup?.children?.find((c) => c.key === 'copy-branch')
        expect(copyBranch).toBeDefined()
        await copyBranch?.onSelect?.()
        expect(copyToClipboard).toHaveBeenCalledWith('hotfix/section-renderer-v1.261121.2')
      })

      it('preserves category prefixes when remote branch label is already stripped of remote', async () => {
        const items = buildBranchContextMenu({
          branchName: 'hotfix/section-renderer-v1.261121.2',
          rawBranchName: 'origin/hotfix/section-renderer-v1.261121.2',
          commit: mockCommit,
          isRemote: true,
          remoteNames: ['origin'],
          config: DEFAULT_CONTEXT_MENU_CONFIG,
        })
        const copyGroup = items.find((i) => i.key === 'menu-copy-group')
        const copyBranch = copyGroup?.children?.find((c) => c.key === 'copy-branch')
        expect(copyBranch).toBeDefined()
        await copyBranch?.onSelect?.()
        expect(copyToClipboard).toHaveBeenCalledWith('hotfix/section-renderer-v1.261121.2')

        const copyFullBranch = copyGroup?.children?.find((c) => c.key === 'copy-full-branch')
        expect(copyFullBranch).toBeDefined()
        await copyFullBranch?.onSelect?.()
        expect(copyToClipboard).toHaveBeenCalledWith('origin/hotfix/section-renderer-v1.261121.2')
      })

      it('strips origin remote name if full remote ref was passed to branchName', async () => {
        const items = buildBranchContextMenu({
          branchName: 'origin/feature/user-dashboard',
          commit: mockCommit,
          isRemote: true,
          config: DEFAULT_CONTEXT_MENU_CONFIG,
        })
        const copyGroup = items.find((i) => i.key === 'menu-copy-group')
        const copyBranch = copyGroup?.children?.find((c) => c.key === 'copy-branch')
        expect(copyBranch).toBeDefined()
        await copyBranch?.onSelect?.()
        expect(copyToClipboard).toHaveBeenCalledWith('feature/user-dashboard')
      })
    })

    describe('context-aware gating for current local, remote, and worktree actions', () => {
      it('hides self-mutating and redundant actions when right-clicking the current local branch', () => {
        const items = buildBranchContextMenu({
          target: 'branch',
          branchName: 'feature/current',
          commit: mockCommit,
          isRemote: false,
          isCurrentBranch: true,
          hasWorktrees: true,
          onSetUpstream: jest.fn(),
          onCreateWorktree: jest.fn(),
          config: {
            ...DEFAULT_CONTEXT_MENU_CONFIG,
            quickActions: ['checkout-branch', 'merge-branch', 'rebase-branch', 'delete-branch', 'compare-workdir', 'push-branch'],
          },
        })

        // Top-level quick actions filter out checkout, merge, rebase, delete, compare-workdir
        expect(items.find((i) => i.key === 'merge-branch')).toBeUndefined()
        expect(items.find((i) => i.key === 'rebase-branch')).toBeUndefined()
        expect(items.find((i) => i.key === 'checkout-branch')).toBeUndefined()
        expect(items.find((i) => i.key === 'delete-branch')).toBeUndefined()
        expect(items.find((i) => i.key === 'compare-workdir')).toBeUndefined()
        expect(items.find((i) => i.key === 'push-branch')).toBeDefined()

        // Submenus also enforce gating
        const branchChildren = items.find((i) => i.key === 'menu-branch-group')?.children || []
        const branchKeys = branchChildren.map((c) => c.key)
        expect(branchKeys).not.toContain('merge-branch')
        expect(branchKeys).not.toContain('rebase-branch')
        expect(branchKeys).not.toContain('delete-branch')
        expect(branchKeys).not.toContain('checkout-branch')
        expect(branchKeys).toContain('rename-branch')
        expect(branchKeys).toContain('push-branch')
        expect(branchKeys).toContain('pull-branch')
        expect(branchKeys).toContain('set-upstream')

        const viewChildren = items.find((i) => i.key === 'menu-view-group')?.children || []
        const viewKeys = viewChildren.map((c) => c.key)
        expect(viewKeys).not.toContain('compare-workdir')
        expect(viewKeys).not.toContain('set-upstream')
        expect(viewKeys).toContain('pin-branch')

        // Worktree submenu is omitted when only onCreateWorktree exists (current branch cannot open a duplicate worktree)
        expect(items.find((i) => i.key === 'menu-worktree-group')).toBeUndefined()
      })

      it('hides local-only actions (rename, set-upstream, push) on remote branches', () => {
        const items = buildBranchContextMenu({
          target: 'branch',
          branchName: 'origin/feature/remote',
          commit: mockCommit,
          isRemote: true,
          isCurrentBranch: false,
          hasWorktrees: true,
          onSetUpstream: jest.fn(),
          config: {
            ...DEFAULT_CONTEXT_MENU_CONFIG,
            quickActions: ['checkout-branch', 'merge-branch', 'rename-branch', 'set-upstream', 'push-branch', 'pull-branch'],
          },
        })

        expect(items.find((i) => i.key === 'rename-branch')).toBeUndefined()
        expect(items.find((i) => i.key === 'set-upstream')).toBeUndefined()
        expect(items.find((i) => i.key === 'push-branch')).toBeUndefined()
        expect(items.find((i) => i.key === 'checkout-branch')).toBeDefined()
        expect(items.find((i) => i.key === 'merge-branch')).toBeDefined()
        expect(items.find((i) => i.key === 'pull-branch')).toBeDefined()

        const branchKeys = (items.find((i) => i.key === 'menu-branch-group')?.children || []).map((c) => c.key)
        expect(branchKeys).not.toContain('rename-branch')
        expect(branchKeys).not.toContain('push-branch')
        expect(branchKeys).toContain('checkout-branch')
        expect(branchKeys).toContain('new-branch')
        expect(branchKeys).toContain('merge-branch')
        expect(branchKeys).toContain('rebase-branch')

        const viewKeys = (items.find((i) => i.key === 'menu-view-group')?.children || []).map((c) => c.key)
        expect(viewKeys).not.toContain('set-upstream')
        expect(viewKeys).toContain('compare-workdir')
      })

      it('omits menu-worktree-group when no real worktree callbacks are wired', () => {
        const unwired = buildBranchContextMenu({
          target: 'branch',
          branchName: 'feat/other',
          commit: mockCommit,
          hasWorktrees: true,
          config: DEFAULT_CONTEXT_MENU_CONFIG,
        })
        expect(unwired.find((i) => i.key === 'menu-worktree-group')).toBeUndefined()

        const onOpenWorktree = jest.fn()
        const wired = buildBranchContextMenu({
          target: 'branch',
          branchName: 'feat/other',
          commit: mockCommit,
          hasWorktrees: true,
          onOpenWorktree,
          config: DEFAULT_CONTEXT_MENU_CONFIG,
        })
        const wtGroup = wired.find((i) => i.key === 'menu-worktree-group')
        expect(wtGroup).toBeDefined()
        expect(wtGroup?.children?.map((c) => c.key)).toEqual(['open-worktree'])
        wtGroup?.children?.[0]?.onSelect?.()
        expect(onOpenWorktree).toHaveBeenCalledWith('feat/other')
      })
    })
  })
})
