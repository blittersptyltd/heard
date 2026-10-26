import { defineConfig, devices } from '@playwright/test'

// Isolated media regressions use the production component and local fixture bytes.
export default defineConfig({
  testDir: './e2e',
  outputDir: '/tmp/heard-video-results',
  testMatch: 'attachment-video.spec.ts',
  timeout: 45_000,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://localhost:6011', trace: 'retain-on-failure' },
  webServer: {
    command: 'node node_modules/storybook/dist/bin/dispatcher.js dev -p 6011 --no-open --ci',
    url: 'http://localhost:6011',
    reuseExistingServer: true,
    timeout: 120_000,
  },
  projects: [
    { name: 'video-chromium', use: { ...devices['iPhone 14'], defaultBrowserType: 'chromium' } },
    { name: 'video-webkit', use: { ...devices['iPhone 14'], defaultBrowserType: 'webkit' } },
  ],
})
