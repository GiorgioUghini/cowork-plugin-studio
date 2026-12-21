import { defineConfig } from '@playwright/test'

const baseURL = process.env.STUDIO_URL || 'http://127.0.0.1:5173'

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  use: {
    baseURL,
    channel: process.platform === 'win32' ? 'msedge' : 'chromium',
  },
  webServer: process.env.STUDIO_URL ? undefined : {
    command: 'npm run dev -- --host 127.0.0.1 --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
