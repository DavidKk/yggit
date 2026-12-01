import { defineConfig } from '@playwright/test'

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3001'
const customDistDir = process.env.NEXT_DIST_DIR?.trim() || (process.env.PLAYWRIGHT_BASE_URL || (process.env.PORT && process.env.PORT !== '3001') ? '.next-e2e' : '')

export default defineConfig({
  testDir: './e2e',
  timeout: 15_000,
  expect: {
    timeout: 5_000,
  },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    headless: true,
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'pnpm dev',
    url: baseURL,
    reuseExistingServer: true,
    timeout: 30_000,
    ...(customDistDir ? { env: { NEXT_DIST_DIR: customDistDir } } : {}),
  },
})
