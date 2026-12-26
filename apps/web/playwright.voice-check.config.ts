import { defineConfig, devices } from '@playwright/test'

/**
 * How much speech the microphone's processing cuts. Runs before a release only
 * (`npm run test:voice`), against the source served by Vite.
 */
export default defineConfig({
  testDir: './voice-check',
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5173' },
  webServer: {
    command: 'npm run dev:e2e',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
  },
})
