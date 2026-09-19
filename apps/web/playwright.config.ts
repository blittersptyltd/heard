import { defineConfig, devices } from '@playwright/test'

const PORT = 3711

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  fullyParallel: false,
  // Every test drives real encryption against one homeserver; serial keeps timings honest.
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
  projects: [{ name: 'iphone', use: { ...devices['iPhone 14'], defaultBrowserType: 'chromium' } }],
})
