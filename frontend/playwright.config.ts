import { defineConfig, devices } from '@playwright/test'

/**
 * Browser tests run against the dev server in mock mode (MSW, development only).
 * They exercise the UI end to end; they do not prove the backend integration.
 */
const PORT = 5173
const baseURL = `http://localhost:${PORT}`
/** Set PLAYWRIGHT_CHANNEL=chrome (or msedge) to use an installed browser instead of Playwright's bundled Chromium. */
const channel = process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], ...channel, viewport: { width: 1440, height: 900 } },
      testIgnore: /mobile\.spec/,
    },
    { name: 'mobile', use: { ...devices['Pixel 7'], ...channel }, testMatch: /mobile\.spec/ },
  ],
  webServer: {
    command: 'npm run dev:mock -- --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
