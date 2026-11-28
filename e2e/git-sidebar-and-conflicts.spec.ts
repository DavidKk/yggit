import { realpathSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import { edgeHandleInitScript, serializeDirectoryToTree } from './helpers/edge-handle-mock'
import { cleanupTestRepo, createRepoWithBareRemote, createRichTestRepo, type RemoteRepoFixture, type RichRepoFixture, runGit } from './helpers/git-fixture'

test.describe('Git Sidebar Icons, Remote Menus, Copy Actions & Conflict View E2E', () => {
  let richFixture: RichRepoFixture
  let remoteFixture: RemoteRepoFixture

  test.beforeAll(() => {
    richFixture = createRichTestRepo()
    remoteFixture = createRepoWithBareRemote()
  })

  test.afterAll(() => {
    cleanupTestRepo(richFixture.repoDir)
    cleanupTestRepo(remoteFixture.rootDir)
  })

  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  })

  test('Conflict badge opens 3-way conflict view and toggles Remerge Diff tab', async ({ page }) => {
    await page.goto(`/local/git?repo=${encodeURIComponent(realpathSync(richFixture.repoDir))}`)

    // Wait for automatic conflict detection badge on the conflicted merge commit row
    const conflictBadge = page.getByRole('button', { name: /Merge encountered conflicts|冲突/i }).first()
    await expect(conflictBadge).toBeVisible()
    await conflictBadge.click()

    // 3-Way conflict view should open immediately showing both sides
    await expect(page.getByText('feat-ui').first()).toBeVisible()
    await expect(page.getByText('main-line').first()).toBeVisible()

    // Switch to Remerge Diff tab
    const remergeTab = page.getByRole('tab', { name: /Remerge Diff/i }).first()
    await expect(remergeTab).toBeVisible()
    await remergeTab.click()
    await expect(remergeTab).toHaveAttribute('aria-selected', 'true')
  })

  test('EDGE highlights historical conflicts when the merge tree matches its first parent', async ({ page }) => {
    const fixture = createRichTestRepo()
    try {
      const { repoDir, mergeHash } = fixture
      const firstParent = runGit(repoDir, ['rev-parse', `${mergeHash}^1`])
      const firstTree = runGit(repoDir, ['rev-parse', `${firstParent}^{tree}`])
      const resolved = runGit(repoDir, ['commit-tree', firstTree, '-p', firstParent, '-p', fixture.featHash, '-m', 'keep first parent after conflict'])
      runGit(repoDir, ['branch', 'keep-first-parent', resolved])
      expect(runGit(repoDir, ['diff', '--name-only', firstParent, resolved])).toBe('')

      const handleId = 'edge_history_conflict'
      await page.addInitScript(edgeHandleInitScript, { handleId, tree: serializeDirectoryToTree(repoDir) })
      await page.goto(`/git?repo=${handleId}`)
      const row = page.getByRole('row').filter({ hasText: 'keep first parent after conflict' })
      await row.click()

      const node = page.locator(`[data-git-node-hash="${resolved}"]`)
      await expect(node).toHaveAttribute('style', /solid var\(--warn\)/)
      const badge = row.getByRole('button', { name: /Merge encountered conflicts|冲突/i })
      await expect(badge).toBeVisible()
      const files = page.getByRole('complementary', { name: /^(Files|文件)$/ })
      await expect(files.getByRole('status')).toHaveText('1')

      await badge.click()
      await expect(files.locator(`[data-git-file-path="${fixture.conflictFile}"]`)).toBeVisible()
      const highlighted = '[data-code-line][class~="ring-warn"]'
      await expect(page.getByRole('region', { name: /First parent/i }).locator(highlighted)).toContainText('const version = 3')
      await expect(page.getByRole('region', { name: /Second parent/i }).locator(highlighted)).toContainText('const version = 2')
      await expect(page.getByRole('region', { name: /Merge result/i }).locator(highlighted)).toContainText('const version = 3')

      await page.getByRole('tab', { name: /Remerge Diff/i }).click()
      await expect(page.locator(highlighted).filter({ hasText: /<<<<<<< / })).toBeVisible()
    } finally {
      cleanupTestRepo(fixture.repoDir)
    }
  })

  test('EDGE commit file links scroll all three panes to the highlighted conflict', async ({ page }) => {
    const fixture = createRichTestRepo({ conflictContextLines: 109 })
    try {
      const { repoDir, mergeHash, conflictFile } = fixture
      const remote = 'https://git.example.com/team/tools/repository.git'
      runGit(repoDir, ['remote', 'add', 'origin', remote])
      const firstParent = runGit(repoDir, ['rev-parse', `${mergeHash}^1`])
      const firstTree = runGit(repoDir, ['rev-parse', `${firstParent}^{tree}`])
      const resolved = runGit(repoDir, ['commit-tree', firstTree, '-p', firstParent, '-p', fixture.featHash, '-m', 'keep first parent after conflict'])
      runGit(repoDir, ['branch', 'keep-first-parent', resolved])
      await page.setViewportSize({ width: 1400, height: 850 })
      await page.addInitScript(edgeHandleInitScript, { handleId: 'edge_conflict_deep_link', tree: serializeDirectoryToTree(repoDir) })
      await page.goto(`/git/git.example.com/team/tools/repository/commit/${resolved}?${new URLSearchParams({ file: conflictFile, remote })}`)

      await expect(page.getByText('1/1', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Next conflict' })).toBeEnabled()
      const panes = [
        { name: /^First parent/, version: 'const version = 3' },
        { name: /^Second parent/, version: 'const version = 2' },
        { name: /^Merge result/, version: 'const version = 3' },
      ]
      for (const { name, version } of panes) {
        const line = page.getByRole('region', { name }).locator('[data-code-line="109"][class~="ring-warn"]')
        await expect(line).toContainText(version)
        await expect(line).toBeInViewport()
      }

      await page.getByRole('tab', { name: /Remerge Diff/i }).click()
      await expect(
        page
          .getByRole('region', { name: /^Remerge Diff/ })
          .locator('[data-code-line][class~="ring-warn"]')
          .filter({ hasText: /<<<<<<< / })
      ).toBeInViewport()
    } finally {
      cleanupTestRepo(fixture.repoDir)
    }
  })

  test('Sidebar header icons (Collapse/Expand, Locate, Add Remote, Add Worktree) and Remote context menu', async ({ page }) => {
    await page.goto(`/local/git?repo=${encodeURIComponent(remoteFixture.repoDir)}`)
    await expect(page.getByText('chore: initial remote commit').first()).toBeVisible()
    await expect(page.getByRole('status', { name: /Switching repository/i })).toHaveCount(0)

    const branchNav = page.getByRole('navigation', { name: /Branches|分支/i }).first()

    // 1. Locate Current Branch icon
    const locateBtn = branchNav.getByRole('button', { name: /Locate current branch|定位当前分支/i }).first()
    await expect(locateBtn).toBeVisible()
    await locateBtn.click({ force: true })
    await expect(branchNav.getByRole('treeitem', { name: /^main/i }).first()).toHaveAttribute('aria-selected', 'true')

    // 2. Add Remote icon -> fill AddRemoteModal -> verify new remote appears
    await branchNav
      .getByRole('button', { name: /^Remote|^远程/i })
      .first()
      .hover()
    const addRemoteBtn = branchNav.getByRole('button', { name: /Add remote|添加远程源/i }).first()
    await expect(addRemoteBtn).toBeVisible()
    await addRemoteBtn.click()

    await page.locator('#add-remote-name-input').fill('upstream')
    await page.locator('#add-remote-pull-url-input').fill(remoteFixture.bareDir)
    await page.getByRole('dialog').last().locator('button[type="submit"]').first().click()

    await expect.poll(() => runGit(remoteFixture.repoDir, ['remote'])).toContain('upstream')

    // 3. Expand Remote section, right-click origin remote group -> Fetch origin & Copy link
    const remoteSectionBtn = branchNav.getByRole('button', { name: /^Remote|^远程/i }).first()
    await remoteSectionBtn.click()
    const originGroupItem = branchNav.getByRole('treeitem', { name: /origin/i }).first()
    await expect(originGroupItem).toBeVisible()

    await originGroupItem.click({ button: 'right', position: { x: 20, y: 10 } })
    const remoteMenu = page.getByRole('menu').first()
    await expect(remoteMenu).toBeVisible()
    await expect(remoteMenu.getByRole('menuitem', { name: /Fetch origin/i }).first()).toBeVisible()
    await remoteMenu
      .getByRole('menuitem', { name: /Fetch origin/i })
      .first()
      .click()

    // 4. Right-click remote branch (origin/main) -> verify actions menu
    const originExpandBtn = originGroupItem.locator('button').first()
    if (await originExpandBtn.isVisible().catch(() => false)) {
      await originExpandBtn.click({ force: true })
    }
    const remoteMainBranch = branchNav.getByRole('treeitem', { name: /^main/i }).nth(1)
    if (await remoteMainBranch.isVisible().catch(() => false)) {
      await remoteMainBranch.click({ button: 'right', position: { x: 20, y: 10 } })
      await expect(page.getByRole('menu').first()).toBeVisible()
      await page.keyboard.press('Escape')
    }

    // 5. Add Worktree icon opens dialog cleanly
    const addWorktreeBtn = branchNav.getByRole('button', { name: /Add Worktree|添加工作区/i }).first()
    await expect(addWorktreeBtn).toBeVisible()
    await addWorktreeBtn.click({ force: true })
    await page.keyboard.press('Escape')
  })

  test('Stash, Tags, Worktrees, and Submodules sidebar panels support expand, search, and context menus', async ({ page }) => {
    // 1. Tags, Worktrees, and Submodules on richFixture
    await page.goto(`/local/git?repo=${encodeURIComponent(richFixture.repoDir)}`)
    await expect(page.getByText('merge: conflicted feat/ui into main').first()).toBeVisible()
    const branchNav = page.getByRole('navigation', { name: /Branches|分支/i }).first()

    // Tags panel: expand, click v1.0.0 tag, right-click context menu
    const tagsBtn = branchNav.getByRole('button', { name: /^Tags|^标签/i }).first()
    await tagsBtn.click()
    const tagItem = branchNav.getByRole('treeitem', { name: /v1\.0\.0/i }).first()
    await expect(tagItem).toBeVisible()
    await tagItem.click()
    await tagItem.click({ button: 'right', position: { x: 20, y: 10 } })
    await expect(page.getByRole('menu').first()).toBeVisible()
    await page.keyboard.press('Escape')

    // Worktrees panel: expand and right-click main worktree
    const worktreesBtn = branchNav.getByRole('button', { name: /^Worktrees|^工作区/i }).first()
    await worktreesBtn.click()
    const worktreeItem = branchNav.getByRole('treeitem', { name: /main/i }).last()
    await expect(worktreeItem).toBeVisible()
    await worktreeItem.click({ button: 'right', position: { x: 20, y: 10 } })
    await expect(page.getByRole('menu').first()).toBeVisible()
    await page.keyboard.press('Escape')

    // Submodules panel: expand/collapse cleanly
    const submodulesBtn = branchNav.getByRole('button', { name: /^Submodules|^子模块/i }).first()
    await submodulesBtn.click()
    await expect(submodulesBtn).toHaveAttribute('aria-expanded', 'true')
    await submodulesBtn.click()
    await expect(submodulesBtn).toHaveAttribute('aria-expanded', 'false')

    // 2. Stash panel on remoteFixture (has uncommitted README.md)
    await page.goto(`/local/git?repo=${encodeURIComponent(remoteFixture.repoDir)}`)
    await expect(page.getByText('chore: initial remote commit').first()).toBeVisible()
    await expect(page.getByRole('status', { name: /Switching repository/i })).toHaveCount(0)

    const banner = page.getByRole('banner').first()
    const toolbarStashBtn = banner.getByRole('button', { name: /^Stash$|^暂存$/i }).first()
    await expect(toolbarStashBtn).toBeEnabled()
    await toolbarStashBtn.click()
    await expect.poll(() => runGit(remoteFixture.repoDir, ['stash', 'list']).length).toBeGreaterThan(0)

    const stashSectionBtn = branchNav.getByRole('button', { name: /^Stash|^暂存/i }).first()
    if ((await stashSectionBtn.getAttribute('aria-expanded')) !== 'true') {
      await stashSectionBtn.click()
    }
    const stashItem = branchNav
      .getByRole('treeitem')
      .filter({ hasText: /WIP on|On main|stash/i })
      .first()
    await expect(stashItem).toBeVisible()
    await stashItem.click({ button: 'right', position: { x: 20, y: 10 } })
    await expect(page.getByRole('menu').first()).toBeVisible()
    await page.keyboard.press('Escape')

    // Restore stashed changes so fixture stays clean
    const toolbarPopBtn = banner.getByRole('button', { name: /^Pop$|^弹出$/i }).first()
    await expect(toolbarPopBtn).toBeEnabled()
    await toolbarPopBtn.click()
    await expect.poll(() => runGit(remoteFixture.repoDir, ['stash', 'list']).length).toBe(0)
  })

  test('Context menu Copy actions copy Commit SHA/Message and File Path to clipboard', async ({ page }) => {
    await page.goto(`/local/git?repo=${encodeURIComponent(richFixture.repoDir)}`)
    await expect(page.getByText('feat(ui): add sub helper and ui mode').first()).toBeVisible()
    await expect(page.getByRole('button', { name: /Merge encountered conflicts|冲突/i }).first()).toBeVisible()
    await expect(page.getByRole('status', { name: /Switching repository/i })).toHaveCount(0)

    // 1. Commit row right-click -> Copy -> Copy Commit SHA
    const commitRow = page.getByText('feat(ui): add sub helper and ui mode').first()
    await commitRow.click({ button: 'right' })

    const copyMenu = page.getByRole('menuitem', { name: /^Copy$|^复制$/i }).first()
    await expect(copyMenu).toBeVisible()
    await copyMenu.hover({ force: true })

    const copyShaItem = page.getByRole('menuitem', { name: /Copy Commit SHA|复制.*Hash|SHA/i }).first()
    await expect(copyShaItem).toBeVisible()
    await copyShaItem.click({ force: true })

    await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).trim()).toContain(richFixture.featHash.slice(0, 7))

    // 2. Click commit -> right-click file -> Copy relative path
    await commitRow.click()
    const treePanel = page.getByRole('complementary', { name: /Files|文件/i }).first()
    const mathFile = treePanel.getByText('math.ts', { exact: true }).first()
    await expect(mathFile).toBeVisible()
    await mathFile.click({ button: 'right' })

    const copyPathItem = page.getByRole('menuitem', { name: /Copy.*Path|复制.*路径/i }).first()
    await expect(copyPathItem).toBeVisible()
    await copyPathItem.click({ force: true })

    await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).trim()).toContain('math.ts')
  })
})
