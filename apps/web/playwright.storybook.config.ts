import { defineConfig } from '@playwright/test'

// Synthetic UI fixtures: no accounts, Matrix server or production data required.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.storybook.spec.ts',
  timeout: 30_000,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:6007', trace: 'retain-on-failure' },
  webServer: {
    command: 'pnpm exec storybook dev --host 127.0.0.1 -p 6007 --no-open --ci',
    url: 'http://127.0.0.1:6007',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
