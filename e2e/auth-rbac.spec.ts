import { expect, test } from '@playwright/test'

test.describe('Authentication & Access Control UI routes', () => {
  test('Persistent top-right Sign In appears on /git and /workdesk (not on /) and /setup, /settings/users render cleanly', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/')
    await expect(page.locator('header').getByRole('link', { name: /^Sign In$|^登录$|^登入$/i })).toHaveCount(0)

    await page.goto('/git')
    const gitHeaderBox = await page.locator('header').boundingBox()
    const gitSignInLink = page.locator('header').getByRole('link', { name: /^Sign In$|^登录$|^登入$/i })
    await expect(gitSignInLink).toBeVisible()
    await expect(gitSignInLink).toHaveAttribute('href', /\/login\?next=/)

    await page.goto('/workdesk')
    const workdeskSignInLink = page.locator('header').getByRole('link', { name: /^Sign In$|^登录$|^登入$/i })
    await expect(workdeskSignInLink).toBeVisible()
    await workdeskSignInLink.click()

    await expect(page).toHaveURL(/\/login\?next=%2Fworkdesk/)
    const loginHeaderBox = await page.locator('header').boundingBox()
    expect(loginHeaderBox?.height).toBe(gitHeaderBox?.height)
    await expect(page.getByRole('heading', { name: /Sign in to Yggit|登录 Yggit|登入 Yggit/i })).toBeVisible()
    const usernameInput = page.getByRole('textbox', { name: /^Username$|^用户名$|^使用者名稱$/i })
    const passwordInput = page.getByRole('textbox', { name: /^Password$|^密码$|^密碼$/i })
    const toggleBtn = page.getByRole('button', { name: /Show password|显示密码|顯示密碼/i })
    await expect(usernameInput).toBeVisible()
    await expect(passwordInput).toBeVisible()
    await expect(toggleBtn).toBeVisible()
    const signetButton = page.getByRole('button', { name: /Signet/i })
    await expect(signetButton).toBeVisible()
    await expect(signetButton).not.toContainText(/2FA/i)

    // Toggle eye button reveals password, then submitting reverts input back to password and waits 1-3s before posting
    await usernameInput.fill('demo-user')
    await passwordInput.fill('demo-secret')
    await expect(passwordInput).toHaveAttribute('type', 'password')
    await toggleBtn.click()
    await expect(passwordInput).toHaveAttribute('type', 'text')

    let requestSentAt = 0
    await page.route('**/api/auth/login', async (route) => {
      requestSentAt = Date.now()
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' } }),
      })
    })

    const submittedAt = Date.now()
    await page.locator('form button[type="submit"]').click()
    await expect(passwordInput).toHaveAttribute('type', 'password')
    await expect(page.getByText(/1–3s|anti-abuse|防风控等待/i)).toBeVisible()
    await expect(page.getByText('Invalid username or password')).toBeVisible()
    expect(requestSentAt - submittedAt).toBeGreaterThanOrEqual(950)
    await page.unroute('**/api/auth/login')

    // Direct /setup?next=/workdesk in Edge mode redirects back to /login?next=/workdesk
    await page.goto('/setup?next=%2Fworkdesk')
    await expect(page).toHaveURL(/\/login\?next=%2Fworkdesk/)

    await page.goto('/settings/users')
    await expect(page.getByRole('heading', { name: /Users & Access|用户与权限/i })).toBeVisible()
    await expect(page.getByText(/Login Protection & Session Gate|登录开关与全局门禁/i)).toBeVisible()
    await expect(page.getByText(/Authentication Provider|身份认证来源/i)).toBeVisible()
    await expect(page.getByText(/Signet Third-Party SSO Login|Signet 三方登录|Signet 第三方登入/i)).toBeVisible()
    await expect(page.getByText(/Built-in Users & Permissions|内置用户与角色管理/i)).toBeVisible()

    expect(pageErrors).toEqual([])
  })
})
