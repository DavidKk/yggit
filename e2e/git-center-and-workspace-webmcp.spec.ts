import { realpathSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { expect, type Page, test } from '@playwright/test'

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

function assertTempRepo(repoDir: string) {
  const normalizedTemp = realpathSync(os.tmpdir())
  const normalizedRepo = realpathSync(repoDir)
  if (!normalizedRepo.startsWith(normalizedTemp + path.sep)) {
    throw new Error(`Refusing to mutate non-temporary repository: ${normalizedRepo}`)
  }
}

test.describe('Center Pane, File Viewer, Logs, and Workdesk WebMCP (Temp Repo & Mocked Push)', () => {
  test.describe.configure({ timeout: 60_000 })

  let fixture: RichRepoFixture
  let featureTipHash: string

  test.beforeAll(() => {
    fixture = createRichTestRepo()
    assertTempRepo(fixture.repoDir)
    runGit(fixture.repoDir, ['checkout', '-b', 'feat/extra', fixture.baseHash])
    writeFileSync(path.join(fixture.repoDir, 'EXTRA.md'), '# Extra branch doc\nCreated in temp fixture.\n')
    runGit(fixture.repoDir, ['add', 'EXTRA.md'])
    runGit(fixture.repoDir, ['commit', '-m', 'docs: add extra feature doc'])
    featureTipHash = runGit(fixture.repoDir, ['rev-parse', 'HEAD'])
    runGit(fixture.repoDir, ['checkout', 'main'])
  })

  test.afterAll(() => {
    cleanupTestRepo(fixture?.repoDir)
  })

  test('navigates center graph/file viewer, executes confirmed temp-repo mutations + mocked push, and exposes logs & workdesk MCP', async ({ page }) => {
    assertTempRepo(fixture.repoDir)
    const repoPath = realpathSync(fixture.repoDir)
    const pushedPayloads: Array<Record<string, unknown>> = []

    const projects = [
      {
        id: 'temp-center-webmcp-fixture',
        name: 'Temp WebMCP Fixture',
        group: '',
        host: 'local',
        localPath: repoPath,
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: false,
      },
    ]

    await page.route('**/api/git/projects', async (route) => {
      if (route.request().method() === 'GET') await route.fulfill({ json: { ok: true, projects, folders: [] } })
      else await route.abort()
    })
    await page.route('**/api/git/workdesk', async (route) => {
      await route.fulfill({ json: { ok: true, items: [], timestamp: Date.now() } })
    })
    await page.route('**/api/git/sync', async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      pushedPayloads.push(body)
      await route.fulfill({ json: { ok: true, message: 'Mocked sync completed without hitting remote' } })
    })

    await page.goto(`/local/git?repo=${encodeURIComponent(repoPath)}`)
    await expect(page).toHaveURL(/\/local\/git\/[^/?]+/)
    await expect(page.locator(`[data-git-commit-hash="${fixture.mergeHash}"]`).first()).toBeVisible()

    // 1. Center Pane read & navigation
    await expect(executeTool(page, 'yggit_get_history_state')).resolves.toMatchObject({
      mode: 'local',
      currentBranch: 'main',
    })
    await expect(executeTool(page, 'yggit_search_commits', { query: 'conflicted feat/ui' })).resolves.toMatchObject({
      scope: 'repository',
      count: 1,
    })
    await expect
      .poll(() => executeTool(page, 'yggit_get_merge_lineage', { hash: fixture.mergeHash, includeDiffFiles: true }))
      .toMatchObject({
        ok: true,
        hasConflict: true,
      })
    await expect(executeTool(page, 'yggit_highlight_merge_lineage', { active: true, hash: fixture.mergeHash })).resolves.toMatchObject({
      ok: true,
      active: true,
    })

    // 2. Select commit -> inspect files -> open & step in File Viewer
    await expect(executeTool(page, 'yggit_select_history_node', { target: 'commit', hash: fixture.mergeHash })).resolves.toMatchObject({
      ok: true,
      target: 'commit',
    })
    await expect
      .poll(() => executeTool(page, 'yggit_list_commit_files', { hash: fixture.mergeHash }))
      .toMatchObject({
        items: expect.arrayContaining([expect.objectContaining({ path: fixture.conflictFile })]),
      })
    await expect(executeTool(page, 'yggit_open_commit_file', { path: fixture.conflictFile, view: 'diff', viewport: 'split' })).resolves.toMatchObject({
      ok: true,
      path: fixture.conflictFile,
      view: 'diff',
    })
    await expect(executeTool(page, 'yggit_get_file_viewer_state')).resolves.toMatchObject({
      viewerOpen: 'file_diff',
      selectedFile: fixture.conflictFile,
      diffViewport: 'split',
    })
    await expect(executeTool(page, 'yggit_step_commit_file', { action: 'close' })).resolves.toMatchObject({ ok: true, action: 'close' })

    // 3. Confirmed writes on temp fixture + mocked Push
    async function respondConfirm(toolName: string, input: Record<string, unknown>, button: 'OK' | 'Cancel') {
      const pending = executeTool(page, toolName, input)
      const dialog = page.getByRole('dialog', { name: /Confirm Git/i })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: button, exact: true }).click()
      return pending
    }

    const headBeforeCancel = runGit(fixture.repoDir, ['rev-parse', 'HEAD'])
    await expect(respondConfirm('yggit_merge_branch', { branch: 'feat/extra', expectedHead: headBeforeCancel }, 'Cancel')).resolves.toEqual({
      ok: true,
      status: 'cancelled',
    })
    expect(runGit(fixture.repoDir, ['rev-parse', 'HEAD'])).toBe(headBeforeCancel)

    await expect(respondConfirm('yggit_create_tag', { tag: 'v-webmcp-temp', target: featureTipHash }, 'OK')).resolves.toMatchObject({
      ok: true,
      tag: 'v-webmcp-temp',
    })
    expect(runGit(fixture.repoDir, ['tag', '--list', 'v-webmcp-temp'])).toBe('v-webmcp-temp')

    await expect(respondConfirm('yggit_merge_branch', { branch: 'feat/extra', expectedHead: headBeforeCancel }, 'OK')).resolves.toMatchObject({
      ok: true,
      branch: 'feat/extra',
    })
    const mergedHead = runGit(fixture.repoDir, ['rev-parse', 'HEAD'])
    expect(mergedHead).not.toBe(headBeforeCancel)

    await expect(respondConfirm('yggit_push_branch', { branch: 'main', expectedHead: mergedHead }, 'OK')).resolves.toMatchObject({
      ok: true,
      branch: 'main',
    })
    expect(pushedPayloads).toEqual([
      expect.objectContaining({
        repo: repoPath,
        action: 'push',
        branch: 'main',
        force: false,
      }),
    ])

    await expect(respondConfirm('yggit_reset_branch', { target: headBeforeCancel, mode: 'soft', expectedHead: mergedHead }, 'OK')).resolves.toMatchObject({
      ok: true,
      mode: 'soft',
    })
    expect(runGit(fixture.repoDir, ['rev-parse', 'HEAD'])).toBe(headBeforeCancel)

    // 4. Workspace Diagnostic Logs & Workdesk WebMCP
    await expect(executeTool(page, 'yggit_get_service_logs', { limit: 10 })).resolves.toMatchObject({
      entries: expect.any(Array),
    })
    await expect(executeTool(page, 'yggit_export_diagnostic_report', {})).resolves.toMatchObject({
      ok: true,
      markdown: expect.stringContaining('Diagnostic Logs'),
    })

    await expect(executeTool(page, 'yggit_open_workdesk')).resolves.toMatchObject({ status: 'accepted' })
    await expect(page).toHaveURL(/\/local\/workdesk$/, { timeout: 20_000 })
    await expect
      .poll(() => executeTool(page, 'yggit_get_workdesk_state'))
      .toMatchObject({
        lanes: ['branch', 'merge', 'standard', 'review'],
      })
    await expect(executeTool(page, 'yggit_open_diagnostic_logs', { tab: 'operations' })).resolves.toMatchObject({
      ok: true,
      tab: 'operations',
    })
    await expect(page).toHaveURL(/\/local\/dev\/logs\/operations$/, { timeout: 20_000 })
  })
})
