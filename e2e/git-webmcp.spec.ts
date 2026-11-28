import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, type Page, test } from '@playwright/test'

import { edgeHandleInitScript, serializeDirectoryToTree } from './helpers/edge-handle-mock'
import { cleanupTestRepo, createRichTestRepo, type RichRepoFixture, runGit } from './helpers/git-fixture'

type WebMcpTestingContext = {
  getTools(): Promise<{ name: string }[]>
  executeTool(tool: { name: string }, input: Record<string, unknown>): Promise<string>
}

type WebMcpDocument = Document & { modelContext: WebMcpTestingContext }

test.use({
  channel: 'chromium',
  launchOptions: { args: ['--enable-features=WebMCP,WebMCPTesting'] },
  locale: 'en-US',
})

async function toolNames(page: Page) {
  return page.evaluate(async () => (await (document as WebMcpDocument).modelContext.getTools()).map(({ name }) => name))
}

async function executeTool(page: Page, name: string, input: Record<string, unknown> = {}) {
  return page.evaluate(
    async ({ name, input }) => {
      const context = (document as WebMcpDocument).modelContext
      const tool = (await context.getTools()).find((entry) => entry.name === name)
      if (!tool) throw new Error(`WebMCP tool ${name} is not registered.`)
      return JSON.parse(await context.executeTool(tool, input))
    },
    { name, input }
  )
}

function commitRow(page: Page, hash: string) {
  return page.locator(`[data-git-commit-hash="${hash}"]`).first()
}

test.describe('Native Git WebMCP', () => {
  test.describe.configure({ timeout: 45_000 })

  let repo: RichRepoFixture
  let otherRepo: RichRepoFixture
  let otherHead: string
  let stashHash: string
  let olderStashHash: string

  test.beforeAll(() => {
    repo = createRichTestRepo()
    otherRepo = createRichTestRepo()
    runGit(repo.repoDir, ['update-ref', 'refs/remotes/origin/feat/ui', repo.featHash])
    execFileSync('git', ['update-ref', '--stdin'], {
      cwd: repo.repoDir,
      input: Array.from({ length: 340 }, (_, index) => `create refs/heads/z-focus/${String(index).padStart(3, '0')} ${repo.featHash}\n`).join(''),
    })
    runGit(otherRepo.repoDir, ['commit', '--allow-empty', '-m', 'second webmcp fixture'])
    otherHead = runGit(otherRepo.repoDir, ['rev-parse', 'HEAD'])
    runGit(repo.repoDir, ['config', 'user.name', 'E2E Bot'])
    runGit(repo.repoDir, ['config', 'user.email', 'e2e@yggit.local'])
    writeFileSync(path.join(repo.repoDir, 'README.md'), 'Older stash contents\n')
    runGit(repo.repoDir, ['stash', 'push', '-m', 'Older stash'])
    olderStashHash = runGit(repo.repoDir, ['rev-parse', 'refs/stash'])
    writeFileSync(path.join(repo.repoDir, 'README.md'), 'WebMCP stash contents\n')
    runGit(repo.repoDir, ['stash', 'push', '-m', 'WebMCP stash'])
    stashHash = runGit(repo.repoDir, ['rev-parse', 'refs/stash'])
  })

  test.afterAll(() => {
    cleanupTestRepo(repo?.repoDir)
    cleanupTestRepo(otherRepo?.repoDir)
  })

  test.beforeEach(async ({ page }) => {
    const projects = [repo, otherRepo].map(({ repoDir }, index) => ({
      id: `webmcp-fixture-${index}`,
      name: `WebMCP Fixture ${index}`,
      group: '',
      host: 'local',
      localPath: realpathSync(repoDir),
      httpsUrl: '',
      local: true,
      remote: false,
      authorized: false,
    }))
    await page.route('**/api/git/projects', async (route) => {
      if (route.request().method() === 'GET') await route.fulfill({ json: { ok: true, projects, folders: [] } })
      else await route.abort()
    })
    await page.goto(`/local/git?repo=${encodeURIComponent(realpathSync(repo.repoDir))}`)
    await expect(page).toHaveURL(/\/local\/git\/[^/?]+/)
    await expect(commitRow(page, repo.mergeHash)).toBeVisible()
    await expect.poll(() => toolNames(page)).toHaveLength(51)
  })

  test('focuses local and remote branches even when the sidebar filter hides the target', async ({ page }) => {
    const branchRow = (name: string) => page.locator(`[data-git-sidebar-branch="${name}"]`)
    await expect(executeTool(page, 'yggit_focus_branch', { kind: 'remote', name: 'feat/ui' })).resolves.toMatchObject({ error: { code: 'branch_not_found' } })
    for (const branch of [
      { kind: 'local', name: 'feat/ui' },
      { kind: 'remote', name: 'origin/feat/ui' },
      { kind: 'local', name: 'z-focus/339' },
    ]) {
      await expect(executeTool(page, 'yggit_focus_branch', branch)).resolves.toMatchObject({ ok: true, branch })
      await expect(branchRow(branch.name)).toHaveAttribute('aria-selected', 'true')
      await expect(branchRow(branch.name)).toBeInViewport()
    }

    await expect(executeTool(page, 'yggit_filter_sidebar_section', { section: 'local', query: 'fix/api' })).resolves.toMatchObject({ ok: true })
    await expect(branchRow('z-focus/339')).toBeHidden()
    await expect(executeTool(page, 'yggit_focus_branch', { kind: 'local', name: 'z-focus/339' })).resolves.toMatchObject({ ok: true })
    await expect(branchRow('z-focus/339')).toHaveAttribute('aria-selected', 'true')
    await expect(branchRow('z-focus/339')).toBeInViewport()

    await expect(executeTool(page, 'yggit_locate_current_branch')).resolves.toMatchObject({ ok: true, branch: 'main' })
    await expect(branchRow('main')).toBeInViewport()
    await expect(branchRow('main')).toHaveCSS('animation-iteration-count', '3')
    await expect(branchRow('main')).toHaveCSS('animation-duration', '0.24s')
    await expect(branchRow('main')).toHaveCSS('box-shadow', 'none')
    await expect.poll(() => page.locator('[data-git-sidebar]').evaluate((element) => getComputedStyle(element, '::after').animationName)).toBe('none')
    await expect(branchRow('main')).not.toHaveClass(/git-sidebar-focus-flash/)
    await expect.poll(() => branchRow('main').evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    expect(runGit(repo.repoDir, ['branch', '--show-current'])).toBe('main')
    expect(runGit(repo.repoDir, ['rev-parse', 'HEAD'])).toBe(repo.mergeHash)
  })

  test('applies and clears the sidebar SOLO action and the WebMCP multi-branch filter', async ({ page }) => {
    const fixHash = runGit(repo.repoDir, ['rev-parse', 'fix/api'])
    const feature = { kind: 'local', name: 'feat/ui' }
    await expect(executeTool(page, 'yggit_focus_branch', feature)).resolves.toMatchObject({ ok: true })
    const branch = page.locator('[data-git-sidebar-branch="feat/ui"]')
    await branch.click({ button: 'right' })
    await page.getByRole('menuitemcheckbox', { name: /^(Show Only This Branch|只看此分支)$/i }).click()
    await expect(commitRow(page, repo.mergeHash)).toBeHidden()
    await expect(commitRow(page, repo.featHash)).toBeVisible()

    await branch.click({ button: 'right' })
    await page.getByRole('menuitemcheckbox', { name: /^(Show All Branches|取消只看)$/i }).click()
    await expect(commitRow(page, repo.mergeHash)).toBeVisible()

    const branches = [
      { kind: 'remote', name: 'origin/feat/ui' },
      { kind: 'local', name: 'fix/api' },
    ]
    await expect(executeTool(page, 'yggit_set_branch_history_filter', { branches })).resolves.toMatchObject({ ok: true, branches })
    await expect(commitRow(page, repo.mergeHash)).toBeHidden()
    await expect(commitRow(page, repo.featHash)).toBeVisible()
    await expect(commitRow(page, fixHash)).toBeVisible()
    await expect(executeTool(page, 'yggit_set_branch_history_filter', { branches: [] })).resolves.toMatchObject({ ok: true, branches: [] })
    await expect(commitRow(page, repo.mergeHash)).toBeVisible()
  })

  test('searches and switches projects, opens project forms, and replaces tools on SPA navigation', async ({ page }) => {
    const projectWrites: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && new URL(request.url()).pathname === '/api/git/projects') projectWrites.push(request.method())
    })
    await page.evaluate(() => Object.defineProperty(document, 'webMcpTestDocument', { value: true }))
    await expect(executeTool(page, 'yggit_open_project_switcher')).resolves.toMatchObject({ ok: true })
    await expect(page.getByRole('heading', { name: /Project Switcher|项目切换器/i })).toBeVisible()

    const firstPage = await executeTool(page, 'yggit_list_projects', { limit: 1 })
    expect(firstPage).toMatchObject({ total: 2, nextOffset: 1, projects: [{ name: 'WebMCP Fixture 0', current: true }] })
    expect(JSON.stringify(firstPage)).not.toContain(realpathSync(repo.repoDir))
    const secondPage = await executeTool(page, 'yggit_list_projects', { limit: 1, offset: 1 })
    const result = await executeTool(page, 'yggit_search_projects', { query: 'fixture 1' })
    expect(result).toMatchObject({ ok: true, total: 1, projects: [{ name: 'WebMCP Fixture 1', canOpen: true }] })
    expect(result.projects).toEqual(secondPage.projects)
    await expect(page.locator('[data-git-search-dropdown] input')).toHaveValue('fixture 1')
    await page.keyboard.press('Escape')
    await expect(executeTool(page, 'yggit_switch_project', { id: result.projects[0].id })).resolves.toMatchObject({ status: 'accepted' })
    await expect(commitRow(page, otherHead)).toBeVisible()
    await expect.poll(() => toolNames(page)).toHaveLength(51)
    await expect(executeTool(page, 'yggit_get_project_context')).resolves.toMatchObject({
      ok: true,
      project: {
        mode: 'local',
        name: 'WebMCP Fixture 1',
        repositoryPath: realpathSync(otherRepo.repoDir),
        currentBranch: 'main',
        headCommit: otherHead,
        workspace: { clean: true },
      },
    })
    expect(await toolNames(page)).not.toContain('yggit_commit_git_changes')
    await expect(executeTool(page, 'yggit_get_sidebar_state')).resolves.toMatchObject({ repository: realpathSync(otherRepo.repoDir).split('/').at(-1) })

    await expect(executeTool(page, 'yggit_add_local_project')).resolves.toMatchObject({ status: 'awaiting_user' })
    await expect(page.getByRole('button', { name: /^(Add Local|添加本地)/i })).toBeFocused()
    for (const [name, title] of [
      ['yggit_add_remote_project', /Add Remote|添加远程/i],
      ['yggit_import_remote_group', /Remote Group|远程组/i],
      ['yggit_create_project_folder', /New Folder|新建文件夹/i],
    ] as const) {
      await expect(executeTool(page, name)).resolves.toMatchObject({ status: 'awaiting_user' })
      const dialog = page.getByRole('dialog', { name: title })
      await expect(dialog).toBeVisible()
      await expect(executeTool(page, 'yggit_switch_project', { id: result.projects[0].id })).resolves.toMatchObject({ error: { code: 'switcher_busy' } })
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    }
    expect(projectWrites).toEqual([])

    await expect(executeTool(page, 'yggit_open_workdesk')).resolves.toMatchObject({ status: 'accepted' })
    await expect(page).toHaveURL(/\/local\/workdesk$/, { timeout: 20_000 })
    await expect.poll(() => toolNames(page)).toHaveLength(18)
    expect(await toolNames(page)).not.toContain('yggit_focus_branch')
    expect(await toolNames(page)).not.toContain('yggit_drop_stash')
    await expect(executeTool(page, 'yggit_switch_project', { id: result.projects[0].id })).resolves.toMatchObject({ error: { code: 'project_not_found' } })

    await page.locator('a[href="/local/settings/models"]').click()
    await expect(page).toHaveURL(/\/local\/settings\/models$/, { timeout: 20_000 })
    await expect
      .poll(async () => (await toolNames(page)).sort())
      .toEqual(['yggit_export_diagnostic_report', 'yggit_get_agent_traces', 'yggit_get_service_logs', 'yggit_open_diagnostic_logs'])
    expect(await page.evaluate(() => 'webMcpTestDocument' in document)).toBe(true)
  })

  test('registers stash tools, refreshes the sidebar, and performs writes after a trusted confirmation', async ({ page }) => {
    const target = { id: 'stash@{0}', hash: stashHash }
    const list = () => executeTool(page, 'yggit_list_sidebar_items', { section: 'stash' })
    await expect.poll(list).toMatchObject({ items: [{ ...target, subject: 'On main: WebMCP stash', hidden: false }, { hash: olderStashHash }] })
    await expect(executeTool(page, 'yggit_filter_sidebar_section', { section: 'stash', query: '' })).resolves.toMatchObject({ ok: true })
    const original = page.getByRole('treeitem', { name: 'On main: WebMCP stash' })
    await expect(original).toBeVisible()
    await expect(executeTool(page, 'yggit_set_stash_hidden', { ...target, hidden: true })).resolves.toMatchObject({ hidden: true })
    await expect(original).toBeHidden()
    await expect(executeTool(page, 'yggit_set_stash_hidden', { ...target, hidden: false })).resolves.toMatchObject({ hidden: false })
    await expect(original).toBeVisible()

    async function respond(name: string, title: string, button: 'OK' | 'Cancel', extra: Record<string, unknown> = {}) {
      const pending = executeTool(page, name, { ...target, ...extra })
      const dialog = page.getByRole('dialog', { name: title })
      await expect(dialog).toContainText(target.id)
      await expect(dialog).toContainText(path.basename(repo.repoDir))
      const action = dialog.getByRole('button', { name: button, exact: true })
      await expect(action).toBeVisible()
      await action.click()
      const result = await pending
      expect(result.ok, JSON.stringify(result)).toBe(true)
      return result
    }

    await expect(respond('yggit_drop_stash', 'Delete Stash', 'Cancel')).resolves.toMatchObject({ status: 'cancelled' })
    expect(runGit(repo.repoDir, ['stash', 'list', '--format=%H'])).toBe(`${stashHash}\n${olderStashHash}`)
    await expect(respond('yggit_edit_stash_message', 'Edit stash message', 'OK', { message: 'Renamed WebMCP stash' })).resolves.toMatchObject({ ok: true, action: 'edit' })
    await expect(page.getByRole('treeitem', { name: 'Renamed WebMCP stash' })).toBeVisible()

    await expect(respond('yggit_apply_stash', 'Apply Stash', 'OK')).resolves.toMatchObject({ ok: true, action: 'apply' })
    expect(readFileSync(path.join(repo.repoDir, 'README.md'), 'utf8')).toBe('WebMCP stash contents\n')
    expect(runGit(repo.repoDir, ['stash', 'list', '--format=%H'])).toBe(`${stashHash}\n${olderStashHash}`)
    runGit(repo.repoDir, ['restore', 'README.md'])

    await expect(respond('yggit_pop_stash', 'Pop Stash', 'OK')).resolves.toMatchObject({ ok: true, action: 'pop' })
    expect(readFileSync(path.join(repo.repoDir, 'README.md'), 'utf8')).toBe('WebMCP stash contents\n')
    expect(runGit(repo.repoDir, ['stash', 'list', '--format=%H'])).toBe(olderStashHash)
    await expect.poll(list).toMatchObject({ items: [{ id: target.id, hash: olderStashHash }] })

    await expect(respond('yggit_drop_stash', 'Delete Stash', 'OK', { hash: olderStashHash })).resolves.toMatchObject({ ok: true, action: 'drop' })
    expect(runGit(repo.repoDir, ['stash', 'list', '--format=%H'])).toBe('')
    await expect.poll(list).toMatchObject({ items: [] })
  })
})

test.describe('Mounted EDGE Git projects', () => {
  test.describe.configure({ timeout: 45_000 })

  let fixture: RichRepoFixture
  const handleId = 'edge_webmcp_fixture'
  const remote = 'https://git.example.test/team/webmcp.git'

  test.beforeEach(() => {
    fixture = createRichTestRepo()
    runGit(fixture.repoDir, ['config', 'user.name', 'E2E Bot'])
    runGit(fixture.repoDir, ['config', 'user.email', 'e2e@yggit.local'])
    runGit(fixture.repoDir, ['remote', 'add', 'origin', remote])
  })

  test.afterEach(() => cleanupTestRepo(fixture?.repoDir))

  async function mount(page: Page) {
    await page.addInitScript(edgeHandleInitScript, { handleId, tree: serializeDirectoryToTree(fixture.repoDir, 'EDGE fixture') })
  }

  test('adapts Git tools to browser permission and confirms writes against the current files and index', async ({ page }) => {
    const gitRequests: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/git/')) gitRequests.push(request.url())
    })
    writeFileSync(path.join(fixture.repoDir, 'README.md'), 'Pending EDGE change\n')
    await page.addInitScript(() => sessionStorage.setItem('e2e-edge-write-denied', 'true'))
    await mount(page)
    await page.goto(`/git?repo=${handleId}`)
    await expect(commitRow(page, fixture.mergeHash)).toBeVisible()
    await expect.poll(() => toolNames(page)).toContain('yggit_read_git_diff')
    expect(await toolNames(page)).not.toContain('yggit_stage_git_files')
    await expect(executeTool(page, 'yggit_get_project_context')).resolves.toMatchObject({
      project: { mode: 'edge', source: 'browser-directory', name: 'EDGE fixture', currentBranch: 'main', remotes: [{ name: 'origin', url: remote }], workspace: { clean: false } },
    })
    await expect(executeTool(page, 'yggit_read_git_diff', { hash: 'WORKTREE', path: 'README.md' })).resolves.toMatchObject({
      ok: true,
      patch: expect.stringContaining('Pending EDGE change'),
    })

    await page.evaluate(() => {
      sessionStorage.removeItem('e2e-edge-write-denied')
      window.dispatchEvent(new Event('focus'))
    })
    await expect.poll(() => toolNames(page)).toContain('yggit_stage_git_files')
    const dialog = page.getByRole('dialog', { name: 'Confirm Agent Git operation' })

    async function confirm(name: string, input: Record<string, unknown>, options: { button?: 'Cancel' | 'OK'; before?: () => Promise<void> } = {}) {
      const pending = executeTool(page, name, input)
      await expect(dialog).toBeVisible()
      await options.before?.()
      await dialog.getByRole('button', { name: options.button ?? 'OK', exact: true }).click()
      return pending
    }

    const paths = { paths: ['README.md'] }
    await expect(confirm('yggit_stage_git_files', paths, { button: 'Cancel' })).resolves.toMatchObject({ error: { code: 'cancelled' } })
    await expect(
      confirm('yggit_stage_git_files', paths, {
        before: () =>
          page.evaluate(async () => {
            const handle = await (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker()
            const readme = await handle.getFileHandle('README.md')
            const writer = await readme.createWritable()
            await writer.write('Edited while confirming\n')
            await writer.close()
          }),
      })
    ).resolves.toMatchObject({ error: { code: 'target_changed' } })
    await expect(confirm('yggit_stage_git_files', paths)).resolves.toMatchObject({ ok: true })
    await expect(confirm('yggit_unstage_git_files', paths)).resolves.toMatchObject({ ok: true })
    await expect(confirm('yggit_stage_git_files', paths)).resolves.toMatchObject({ ok: true })
    await expect(confirm('yggit_commit_git_changes', { message: 'commit via EDGE WebMCP' })).resolves.toMatchObject({ ok: true })
    await expect(page.getByText('commit via EDGE WebMCP', { exact: true }).first()).toBeVisible()

    await expect(confirm('yggit_create_git_branch', { branch: 'new-webmcp-branch', hash: fixture.mergeHash })).resolves.toMatchObject({ ok: true })
    await expect(confirm('yggit_checkout_git_branch', { branch: 'new-webmcp-branch', hash: fixture.mergeHash })).resolves.toMatchObject({ ok: true })
    await expect(executeTool(page, 'yggit_get_project_context')).resolves.toMatchObject({ project: { currentBranch: 'new-webmcp-branch' } })

    await expect(
      confirm(
        'yggit_create_git_branch',
        { branch: 'revoked', hash: fixture.mergeHash },
        {
          before: () => page.evaluate(() => sessionStorage.setItem('e2e-edge-write-denied', 'true')),
        }
      )
    ).resolves.toMatchObject({ error: { code: 'permission_denied' } })
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => toolNames(page)).not.toContain('yggit_create_git_branch')
    await expect(executeTool(page, 'yggit_list_git_branches')).resolves.toMatchObject({ ok: true })
    expect(gitRequests).toEqual([])
  })

  test('opens a private remote deep link and highlights the conflict when the merge chose the first parent', async ({ page }) => {
    runGit(fixture.repoDir, ['checkout', 'HEAD^1', '--', fixture.conflictFile])
    runGit(fixture.repoDir, ['commit', '--amend', '--no-edit'])
    const hash = runGit(fixture.repoDir, ['rev-parse', 'HEAD'])
    expect(runGit(fixture.repoDir, ['diff', 'HEAD^1', 'HEAD', '--', fixture.conflictFile])).toBe('')
    expect(runGit(fixture.repoDir, ['show', '--remerge-diff', 'HEAD', '--', fixture.conflictFile])).toContain('<<<<<<<')
    await mount(page)
    await page.goto(`/git/git.example.test/team/webmcp/commit/${hash}?file=${encodeURIComponent(fixture.conflictFile)}&remote=${encodeURIComponent(remote)}`)

    await expect(page.getByText(/^First parent ·/)).toBeVisible()
    await expect(page.getByText(/^Second parent ·/)).toBeVisible()
    await expect(page.getByText(/^Merge result ·/)).toBeVisible()
    await expect(page).toHaveURL(/[?&]view=conflict\b/)
    const markedLines = page.locator('[data-code-line][class~="ring-warn"]')
    await expect(markedLines).toHaveCount(3)
    await expect(markedLines).toContainText(['const version = 3', 'const version = 2', 'const version = 3'])
    await expect(page.getByRole('region', { name: /^Second parent ·/ })).toContainText('const mode = "feat-ui"')
    await expect(page.getByRole('region', { name: /^Merge result ·/ })).toContainText('const mode = "main-line"')

    // Reloading on ?view=conflict stays in conflict preview rather than falling back to file preview.
    await page.reload()
    await expect(page.getByText(/^Merge result ·/)).toBeVisible()
    await expect(page).toHaveURL(/[?&]view=conflict\b/)

    await page.getByRole('button', { name: 'Diff view', exact: true }).click()
    await expect(page.getByText(/^Merge result ·/)).toHaveCount(0)
    await expect(page).toHaveURL(/[?&]view=diff\b/)

    // Switching to File view encodes ?view=file and survives reload cleanly.
    await page.getByRole('tab', { name: 'File view', exact: true }).click()
    await expect(page).toHaveURL(/[?&]view=file\b/)
    await page.reload()
    await expect(page.getByRole('tabpanel', { name: 'File view' })).toBeVisible()
    await expect(page).toHaveURL(/[?&]view=file\b/)

    await page.getByRole('button', { name: /^utils\b/ }).click()
    await page.getByText('math.ts', { exact: true }).click()
    await expect(page.getByRole('region', { name: 'Content changes' })).toContainText('export const sub')
    await expect(page).toHaveURL(/[?&]view=diff\b/)
    await expect(page.getByText(/^Merge result ·/)).toHaveCount(0)
  })
})
