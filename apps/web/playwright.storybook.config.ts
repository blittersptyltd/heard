import { defineConfig } from '@playwright/test'

const port = Number(process.env.HEARD_STORYBOOK_PORT ?? 6007)

// Synthetic UI fixtures: no accounts, Matrix server or production data required.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.storybook.spec.ts',
  timeout: 30_000,
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure' },
  webServer: {
    command: `corepack pnpm exec storybook dev --host 127.0.0.1 -p ${port} --no-open --ci`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
