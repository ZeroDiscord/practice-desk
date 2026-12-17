import { defineConfig, devices } from '@playwright/test'

/**
 * integration.py selects the built application and real API. The standalone
 * development suite uses simulated fixtures and a separate test directory.
 */
const live = process.env.DESK_LIVE === '1'
const PORT = live ? 14173 : 5173
const baseURL = `http://localhost:${PORT}`
/** Set PLAYWRIGHT_CHANNEL=chrome (or msedge) to use an installed browser instead of Playwright's bundled Chromium. */
const channel = process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}

export default defineConfig({
  testDir: live ? './live' : './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: !live && process.env.CI ? 1 : 0,
  workers: live ? 1 : process.env.CI ? 2 : 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL,
    serviceWorkers: live ? 'block' : 'allow',
    trace: live ? 'off' : 'retain-on-failure',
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
    command: live ? 'npm run preview -- --port 14173 --strictPort' : 'npm run dev:mock -- --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: !live && !process.env.CI,
    timeout: 120_000,
  },
})
