import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Integration tests share the seeded alice/bob accounts on the local homeserver,
    // so test files must not run at the same time.
    fileParallelism: false,
  },
})
