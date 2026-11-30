import { expect, test } from '@playwright/test'

test.describe('Authentication & Access Control UI routes', () => {
  test('Persistent top-right Sign In appears on /git and /workdesk (not on /) and /setup, /settings/users render cleanly', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/')
    await expect(page.locator('header').getByRole('link', { name: /^Sign In$|^登录$|^登入$/i })).toHaveCount(0)

    await page.goto('/git')
    const gitSignInLink = page.locator('header').getByRole('link', { name: /^Sign In$|^登录$|^登入$/i })
    await expect(gitSignInLink).toBeVisible()
    await expect(gitSignInLink).toHaveAttribute('href', /\/login\?next=/)

    await page.goto('/workdesk')
    const workdeskSignInLink = page.locator('header').getByRole('link', { name: /^Sign In$|^登录$|^登入$/i })
    await expect(workdeskSignInLink).toBeVisible()
    await workdeskSignInLink.click()

    await expect(page).toHaveURL(/\/login\?next=%2Fworkdesk/)
    await expect(page.getByRole('heading', { name: /Sign in to Yggit|登录 Yggit|登入 Yggit/i })).toBeVisible()
    await expect(page.getByRole('textbox', { name: /^Username$|^用户名$|^使用者名稱$/i })).toBeVisible()
    await expect(page.getByRole('textbox', { name: /^Password$|^密码$|^密碼$/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /Show password|显示密码|顯示密碼/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /Signet/i })).toBeVisible()

    // Direct /setup?next=/workdesk in Edge mode redirects back to /login?next=/workdesk
    await page.goto('/setup?next=%2Fworkdesk')
    await expect(page).toHaveURL(/\/login\?next=%2Fworkdesk/)

    await page.goto('/settings/users')
    await expect(page.getByRole('heading', { name: /Users & Access|用户与权限/i })).toBeVisible()
    await expect(page.getByText(/Login Protection & Session Gate|登录开关与全局门禁/i)).toBeVisible()
    await expect(page.getByText(/Authentication Provider|身份认证来源/i)).toBeVisible()
    await expect(page.getByText(/Signet \(vercel-2fa\)/i)).toBeVisible()
    await expect(page.getByText(/Built-in Users & Permissions|内置用户与角色管理/i)).toBeVisible()

    expect(pageErrors).toEqual([])
  })
})
