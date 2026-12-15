import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: { baseURL: 'http://localhost:5240', contextOptions: { reducedMotion: 'reduce' } },
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:5240',
    reuseExistingServer: !process.env.CI,
  },
})
