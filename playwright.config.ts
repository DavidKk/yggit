import { defineConfig } from '@playwright/test'

// Strip ambient proxy variables so loopback E2E requests never route through a developer's external proxy.
for (const key of ['http_proxy', 'https_proxy', 'all_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) {
  delete process.env[key]
}
process.env.NO_PROXY = 'localhost,127.0.0.1'
process.env.no_proxy = 'localhost,127.0.0.1'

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
  preserveOutput: 'failures-only',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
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
