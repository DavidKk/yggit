import { expect, test } from '@playwright/test'

test.describe('Authentication & Access Control UI routes', () => {
  test('/setup, /login, and /settings/users render cleanly without runtime errors', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/setup')
    await expect(page.getByRole('heading', { name: /Initialize Administrator|初始化管理员账号/i })).toBeVisible()
    await expect(page.getByRole('textbox', { name: /^Username$|^用户名$/i })).toBeVisible()
    await expect(page.getByRole('textbox', { name: /^Password$|^密码$/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /Show password|显示密码/i })).toBeVisible()

    await page.goto('/settings/users')
    await expect(page.getByRole('heading', { name: /Users & Access|用户与权限/i })).toBeVisible()
    await expect(page.getByText(/Login Protection & Session Gate|登录开关与全局门禁/i)).toBeVisible()
    await expect(page.getByText(/Authentication Provider|身份认证来源/i)).toBeVisible()
    await expect(page.getByText(/Signet \(vercel-2fa\)/i)).toBeVisible()
    await expect(page.getByText(/Built-in Users & Permissions|内置用户与角色管理/i)).toBeVisible()

    expect(pageErrors).toEqual([])
  })
})
