import { defineConfig } from '@playwright/test'
import { webOrigin } from './tests/web-origin'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: { baseURL: webOrigin, contextOptions: { reducedMotion: 'reduce' } },
  webServer: process.env.PLAYWRIGHT_TEST_BASE_URL ? undefined : {
    command: 'pnpm dev',
    url: webOrigin,
    reuseExistingServer: !process.env.CI,
  },
})
