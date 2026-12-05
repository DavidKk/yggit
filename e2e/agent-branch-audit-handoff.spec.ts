import { expect, type Page, test } from '@playwright/test'

import { cleanupTestRepo, createRichTestRepo, runGit } from './helpers/git-fixture'

test.use({ locale: 'en-US' })

async function stubModelProfile(page: Page) {
  await page.route('**/api/git/agent/profiles', (route) =>
    route.fulfill({
      json: {
        stored: {
          activeId: 'e2e-branch-profile',
          profiles: [{ id: 'e2e-branch-profile', name: 'Branch E2E', config: { provider: 'vercel-free', model: 'test-model', temperature: 0, stream: true } }],
        },
      },
    })
  )
}

function completion(delta: object, finishReason: 'stop' | 'tool_calls') {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`
}

test('selects a Git repository from Settings and saves a local branch audit in the original chat', async ({ page }) => {
  test.setTimeout(90_000)
  const { repoDir, featHash } = createRichTestRepo()
  const source = '/local/settings/models'
  let projectId: string | undefined
  try {
    runGit(repoDir, ['branch', 'merge/ready', featHash])
    runGit(repoDir, ['update-ref', 'refs/remotes/origin/merge/remote-only', featHash])
    await stubModelProfile(page)
    await page.addInitScript(() => localStorage.setItem('yggit.agent.browser-ai-dismissed.v1', '1'))
    await page.goto(source)
    const registration = await page.evaluate(async (path) => {
      const response = await fetch('/api/git/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, discover: false }),
      })
      return { status: response.status, data: await response.json() }
    }, repoDir)
    expect(registration.status, JSON.stringify(registration.data)).toBe(200)
    const { project } = registration.data
    projectId = project.id
    expect(projectId).toBeTruthy()

    const args = { kind: 'local', prefix: 'merge/', mergedInto: 'main' }
    let advertised = false
    await page.route('**/api/git/agent/gateway', async (route) => {
      const payload = route.request().postDataJSON() as { tools?: { function: { name: string; description: string } }[] }
      const capability = payload.tools?.find(({ function: definition }) => definition.name === 'yggit_audit_branches')
      advertised ||= Boolean(capability?.function.description.includes('no mounted branch audit tool'))
      const toolCall = { index: 0, id: 'e2e-audit', type: 'function', function: { name: 'yggit_audit_branches', arguments: JSON.stringify(args) } }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: completion({ tool_calls: [toolCall] }, 'tool_calls'),
      })
    })

    await page
      .getByRole('button', { name: /Wake Yggi/i })
      .first()
      .click()
    const input = page.getByPlaceholder(/Ask about Git history|Ask Yggi/i).last()
    await input.fill('Show local branches with the prefix merge/ that are merged into main.')
    await input.press('Enter')

    const card = page.getByTestId('agent-suggestion-card').last()
    await expect(card).toBeVisible()
    expect(advertised).toBe(true)
    const open = card.getByRole('button', { name: 'Open Git and query' })
    await expect(open).toBeDisabled()
    await card.getByRole('combobox', { name: 'Select a repository' }).selectOption(`local:${projectId}`)
    await expect(page).toHaveURL(new RegExp(`${source}$`))
    await open.click()

    await expect(page).toHaveURL(/\/local\/git\/[^/?]+/, { timeout: 20_000 })
    await expect(page.getByText('Branch query results saved in the original chat.')).toBeVisible({ timeout: 20_000 })
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${source}$`))
    await expect(page.getByText('Matching local branches (1)')).toBeVisible()
    await expect(page.getByText('merge/ready', { exact: true })).toBeVisible()
    await expect(page.getByText('origin/merge/remote-only', { exact: true })).toHaveCount(0)
  } finally {
    if (projectId) await page.request.post('/api/git/projects', { headers: { Referer: new URL(source, page.url()).href }, data: { action: 'removeProject', id: projectId } })
    cleanupTestRepo(repoDir)
  }
})

test('keeps the quoted refs out of the user bubble and deletes only the checked branch', async ({ page }) => {
  test.setTimeout(90_000)
  const { repoDir } = createRichTestRepo()
  try {
    runGit(repoDir, ['branch', 'merge/keep'])
    runGit(repoDir, ['branch', 'merge/remove'])
    await stubModelProfile(page)
    let quotedModelInput = ''
    const firstRequest = 'Which branches are already merged into test or release?'
    const deleteRequest = 'Delete the local branches in merge/'
    await page.route('**/api/git/agent/gateway', async (route) => {
      const payload = route.request().postDataJSON() as { messages: { role: string; content: string }[] }
      const latest = payload.messages.filter((message) => message.role === 'user').at(-1)?.content || ''
      if (!latest.includes(deleteRequest)) {
        quotedModelInput = latest
        await route.fulfill({ contentType: 'text/event-stream', body: completion({ content: 'Quote received.' }, 'stop') })
        return
      }
      const toolCall = {
        index: 0,
        id: 'e2e-cleanup',
        type: 'function',
        function: { name: 'yggit_cleanup_branches', arguments: JSON.stringify({ kind: 'local', names: ['merge/keep', 'merge/remove'] }) },
      }
      await route.fulfill({ contentType: 'text/event-stream', body: completion({ tool_calls: [toolCall] }, 'tool_calls') })
    })

    await page.goto(`/local/git?repo=${encodeURIComponent(repoDir)}`)
    await page.locator('[data-git-tree-id="local:merge"]').click({ button: 'right' })
    await page.locator('[data-menu-key="quote-folder-to-agent"]').click()
    const quoteInput = page.getByPlaceholder(/Ask a follow-up/)
    await quoteInput.fill(firstRequest)
    await quoteInput.press('Enter')
    const quickResponse = page.getByRole('dialog', { name: 'Yggi Quick Response' })
    await expect(quickResponse.getByText('Quote received.', { exact: true })).toBeVisible()
    const bubble = quickResponse.getByText(firstRequest, { exact: true })
    await expect(bubble).toBeVisible()
    await expect(quickResponse.getByText('Local branch folder merge (2)', { exact: true })).toBeVisible()
    await expect(bubble.locator('..').getByText('merge/keep')).toHaveCount(0)
    expect(quotedModelInput.match(/merge\/keep/g)).toHaveLength(1)
    expect(quotedModelInput).toContain('merge/remove')

    const input = page.getByPlaceholder(/Ask about Git history|Ask Yggi/i).last()
    await input.fill(deleteRequest)
    await input.press('Enter')
    const approval = page.getByRole('alertdialog').last()
    const keep = approval.getByRole('checkbox', { name: /merge\/keep/ })
    const remove = approval.getByRole('checkbox', { name: /merge\/remove/ })
    await expect(keep).toBeChecked()
    await expect(remove).toBeChecked()
    await keep.uncheck()
    await approval.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => runGit(repoDir, ['branch', '--list', 'merge/*'])).toBe('merge/keep')
  } finally {
    cleanupTestRepo(repoDir)
  }
})
