import { expect, test } from '@playwright/test'

import { edgeHandleInitScript, serializeDirectoryToTree } from './helpers/edge-handle-mock'
import { cleanupTestRepo, createRepoWithBareRemote, type RemoteRepoFixture, runGit } from './helpers/git-fixture'

test.describe('Worktree -> File Diff -> Stage -> Commit -> Push Full Chain (Local & Edge)', () => {
  let fixture: RemoteRepoFixture

  test.beforeEach(() => {
    fixture = createRepoWithBareRemote()
  })

  test.afterEach(() => {
    cleanupTestRepo(fixture.rootDir)
  })

  test('Local mode: Worktree -> expand files -> view diff -> stage -> commit -> push', async ({ page }) => {
    await page.goto(`/local/git?repo=${encodeURIComponent(fixture.repoDir)}`)

    // 1. Verify Working tree row and click it
    const historyRegion = page.getByRole('region', { name: /Commit history|提交历史/i }).first()
    const worktreeRow = historyRegion.getByRole('row').first()
    await expect(worktreeRow).toBeVisible()
    await expect(worktreeRow).toContainText(/Working tree|工作区/i)
    await worktreeRow.click()

    // 2. Verify Working tree file list and click README.md to view diff content
    const treePanel = page.getByRole('complementary', { name: /Working tree|工作区/i }).first()
    await expect(treePanel).toBeVisible()
    const readmeBtn = treePanel.getByText('README.md', { exact: true }).first()
    await expect(readmeBtn).toBeVisible()
    await expect(treePanel.getByText('worktree.txt', { exact: true }).first()).toBeVisible()
    await readmeBtn.click()

    await expect(page.getByText('Modified in worktree').first()).toBeVisible()

    // 3. Stage/Unstage all and toggle Worktree layout with keyboard shortcuts, then focus commit summary via Cmd/Ctrl+Alt+M
    await page.keyboard.press('ControlOrMeta+Alt+v')
    await expect(treePanel.getByRole('button', { name: /Switch to split|切换为上下分栏/i }).first()).toBeVisible()
    await page.keyboard.press('ControlOrMeta+Alt+v')
    await expect(treePanel.getByRole('button', { name: /Switch to unified|切换为统一/i }).first()).toBeVisible()

    await page.keyboard.press('ControlOrMeta+Alt+s')
    await expect(treePanel.getByText(/Staged Changes|已暂存文件/i).first()).toBeVisible()
    await expect(treePanel.getByRole('button', { name: /Unstage all|全部取消暂存|取消暂存全部/i }).first()).toBeVisible()
    await page.keyboard.press('ControlOrMeta+Alt+u')
    await expect(treePanel.getByRole('button', { name: /Stage All|全部暂存|暂存全部/i }).first()).toBeVisible()
    await page.keyboard.press('ControlOrMeta+Alt+s')
    await expect(treePanel.getByRole('button', { name: /Unstage all|全部取消暂存|取消暂存全部/i }).first()).toBeVisible()

    // 4. Commit changes (focus summary via ControlOrMeta+Alt+m)
    const summaryInput = treePanel.getByRole('textbox', { name: /Commit summary|提交摘要/i }).first()
    await page.keyboard.press('ControlOrMeta+Alt+m')
    await expect(summaryInput).toBeFocused()
    await summaryInput.fill('feat(e2e): local full chain commit')
    await summaryInput.press('ControlOrMeta+Enter')
    await expect(page.getByText('feat(e2e): local full chain commit').first()).toBeVisible()

    // 5. Push to bare origin remote and verify remote HEAD
    await page
      .getByRole('button', { name: /^Push$|^推送$/i })
      .first()
      .click()
    await expect.poll(() => runGit(fixture.bareDir, ['log', '-n', '1', '--pretty=%s'])).toBe('feat(e2e): local full chain commit')
  })

  test('Edge mode: Worktree -> expand files -> view diff -> stage -> commit -> push with zero /api/git/* calls', async ({ page }) => {
    const apiGitRequests: string[] = []
    page.on('request', (req) => {
      if (req.url().includes('/api/git/')) {
        apiGitRequests.push(`${req.method()} ${req.url()}`)
      }
    })

    const tree = serializeDirectoryToTree(fixture.repoDir, 'e2e-edge-repo')
    const handleId = 'edge_e2e_worktree'

    await page.addInitScript(() => {
      window.localStorage.setItem('yggit.driver_mode', 'edge')
    })
    await page.addInitScript(edgeHandleInitScript, { handleId, tree })

    await page.goto('/git')
    const reAuthBtn = page.getByRole('button', { name: /Select folder to re-authorize|Add local|添加本地/i }).first()
    if (await reAuthBtn.isVisible().catch(() => false)) {
      await reAuthBtn.click()
    } else {
      await page
        .getByRole('button', { name: /No repository open|Project switcher|未打开仓库|项目切换/i })
        .first()
        .click()
      await page
        .getByRole('button', { name: /Add local|添加本地/i })
        .first()
        .click()
    }

    // 1. Verify Working tree row appears in Edge mode
    const historyRegion = page.getByRole('region', { name: /Commit history|提交历史/i }).first()
    const worktreeRow = historyRegion.getByRole('row').first()
    await expect(worktreeRow).toBeVisible()
    await expect(worktreeRow).toContainText(/Working tree|工作区/i)
    await worktreeRow.click()

    // 2. Expand/view files in Working tree and click README.md to view diff content
    const treePanel = page.getByRole('complementary', { name: /Working tree|工作区/i }).first()
    await expect(treePanel).toBeVisible()
    const readmeBtn = treePanel.getByText('README.md', { exact: true }).first()
    await expect(readmeBtn).toBeVisible()
    await readmeBtn.click()

    await expect(page.getByText('Modified in worktree').first()).toBeVisible()

    // 3. Stage all, unstage all, then re-stage all purely in browser (Edge mode)
    await treePanel
      .getByRole('button', { name: /Stage All|全部暂存/i })
      .first()
      .click()
    const unstageAllBtn = treePanel.getByRole('button', { name: /Unstage All|全部取消暂存/i }).first()
    await expect(unstageAllBtn).toBeVisible()
    await unstageAllBtn.click()
    const stageAllBtn = treePanel.getByRole('button', { name: /Stage All|全部暂存/i }).first()
    await expect(stageAllBtn).toBeVisible()
    await stageAllBtn.click()
    await expect(unstageAllBtn).toBeVisible()

    // 4. Commit changes purely in browser (isomorphic-git)
    const summaryInput = treePanel.getByRole('textbox', { name: /Commit summary|提交摘要/i }).first()
    await summaryInput.fill('feat(e2e): edge full chain commit')
    await summaryInput.press('ControlOrMeta+Enter')
    await expect(page.getByText('feat(e2e): edge full chain commit').first()).toBeVisible()

    // 5. Trigger Push against the local bare filesystem path remote: verify Edge driver handles it
    //    without /api/git/* calls and explains local filesystem path limitation cleanly
    await page
      .getByRole('button', { name: /^Push$|^推送$/i })
      .first()
      .click()
    await expect(page.getByText(/local filesystem path/i).first()).toBeVisible()
    expect(apiGitRequests).toEqual([])
  })

  test('Edge mode: HTTPS remote Push uses PAT modal + /api/git-proxy Smart HTTP transport with zero /api/git/* calls', async ({ page }) => {
    const apiGitRequests: string[] = []
    const proxyRequests: Array<{ method: string; url: string; authHeader: string | null }> = []

    const baseSha = runGit(fixture.repoDir, ['rev-parse', 'HEAD'])
    runGit(fixture.repoDir, ['remote', 'set-url', 'origin', 'https://github.com/e2e-mock/yggit-demo.git'])

    const pktLine = (line: string): Buffer => {
      const payload = Buffer.from(line, 'utf8')
      const len = (payload.length + 4).toString(16).padStart(4, '0')
      return Buffer.concat([Buffer.from(len, 'ascii'), payload])
    }

    const buildAdvertiseBody = (): Buffer =>
      Buffer.concat([
        pktLine('# service=git-receive-pack\n'),
        Buffer.from('0000', 'ascii'),
        pktLine(`${baseSha} refs/heads/main\0report-status side-band-64k agent=git/e2e-mock\n`),
        Buffer.from('0000', 'ascii'),
      ])

    const buildReceivePackResult = (): Buffer => {
      const reportStatus = Buffer.concat([pktLine('unpack ok\n'), pktLine('ok refs/heads/main\n'), Buffer.from('0000', 'ascii')])
      const sidebandFrame = Buffer.concat([Buffer.from((reportStatus.length + 5).toString(16).padStart(4, '0'), 'ascii'), Buffer.from([0x01]), reportStatus])
      return Buffer.concat([sidebandFrame, Buffer.from('0000', 'ascii')])
    }

    page.on('request', (req) => {
      if (req.url().includes('/api/git/')) {
        apiGitRequests.push(`${req.method()} ${req.url()}`)
      }
    })

    await page.route('**/api/git-proxy/**', async (route) => {
      const request = route.request()
      const headers = await request.allHeaders()
      const authHeader = headers.authorization ?? null
      proxyRequests.push({ method: request.method(), url: request.url(), authHeader })

      if (!authHeader || !authHeader.startsWith('Basic ')) {
        await route.fulfill({
          status: 401,
          headers: { 'www-authenticate': 'Basic realm="GitHub"' },
          body: 'Authentication required',
        })
        return
      }

      if (request.method() === 'GET' && request.url().includes('/info/refs?service=git-receive-pack')) {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/x-git-receive-pack-advertisement' },
          body: buildAdvertiseBody(),
        })
        return
      }

      if (request.method() === 'POST' && request.url().endsWith('/git-receive-pack')) {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/x-git-receive-pack-result' },
          body: buildReceivePackResult(),
        })
        return
      }

      await route.fulfill({ status: 400, body: 'Unexpected proxy call' })
    })

    const tree = serializeDirectoryToTree(fixture.repoDir, 'e2e-edge-https-repo')
    const handleId = 'edge_e2e_https_push'

    await page.addInitScript(() => {
      window.localStorage.setItem('yggit.driver_mode', 'edge')
    })
    await page.addInitScript(edgeHandleInitScript, { handleId, tree })

    await page.goto('/git')
    const reAuthBtn = page.getByRole('button', { name: /Select folder to re-authorize|Add local|添加本地/i }).first()
    if (await reAuthBtn.isVisible().catch(() => false)) {
      await reAuthBtn.click()
    } else {
      await page
        .getByRole('button', { name: /No repository open|Project switcher|未打开仓库|项目切换/i })
        .first()
        .click()
      await page
        .getByRole('button', { name: /Add local|添加本地/i })
        .first()
        .click()
    }

    const historyRegion = page.getByRole('region', { name: /Commit history|提交历史/i }).first()
    const worktreeRow = historyRegion.getByRole('row').first()
    await expect(worktreeRow).toBeVisible()
    await worktreeRow.click()

    const treePanel = page.getByRole('complementary', { name: /Working tree|工作区/i }).first()
    await treePanel
      .getByRole('button', { name: /Stage All|全部暂存/i })
      .first()
      .click()
    const summaryInput = treePanel.getByRole('textbox', { name: /Commit summary|提交摘要/i }).first()
    await summaryInput.fill('feat(e2e): edge https pat push')
    await summaryInput.press('ControlOrMeta+Enter')
    await expect(page.getByText('feat(e2e): edge https pat push').first()).toBeVisible()

    await page
      .getByRole('button', { name: /^Push$|^推送$/i })
      .first()
      .click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(/Personal Access Token/i).fill('ghp_e2e_mock_pat_token')
    await dialog.getByRole('button', { name: /^Continue$|^继续$|^繼續$/i }).click()

    await expect(page.getByText(/Pushed successfully|推送成功|已推送到遠端/i).first()).toBeVisible()
    await expect(dialog).toBeHidden()
    expect(apiGitRequests).toEqual([])
    expect(proxyRequests.some((r) => r.method === 'POST' && r.url.endsWith('/git-receive-pack') && r.authHeader?.startsWith('Basic '))).toBe(true)
  })
})
