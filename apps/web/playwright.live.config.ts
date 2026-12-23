import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

// Core flows against the real server, PostgreSQL and Redis; nothing is mocked. The specs in e2e/
// use a mock API, so they cannot see a broken query or a permission the server does not enforce.
// Accounts and servers are created on every run: use a throwaway database.
const databaseUrl = process.env.E2E_DATABASE_URL
const redisUrl = process.env.E2E_REDIS_URL
if (!databaseUrl || !redisUrl) {
  throw new Error('Set E2E_DATABASE_URL and E2E_REDIS_URL to a throwaway PostgreSQL and Redis database.')
}
const apiUrl = 'http://127.0.0.1:3101'
const webUrl = 'http://127.0.0.1:5273'

export default defineConfig({
  testDir: './e2e-live',
  outputDir: './test-results/live',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  use: { ...devices['Desktop Chrome'], baseURL: webUrl, trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'cargo run --locked',
      cwd: '../server',
      url: `${apiUrl}/health`,
      timeout: 600_000,
      reuseExistingServer: false,
      stdout: 'pipe',
      env: {
        APP_ENV: 'development',
        DATABASE_URL: databaseUrl,
        REDIS_URL: redisUrl,
        REDIS_PASSWORD: '',
        SERVER_HOST: '127.0.0.1',
        SERVER_PORT: '3101',
        CORS_ORIGINS: webUrl,
        COOKIE_SECURE: 'false',
        JWT_SECRET: randomBytes(32).toString('hex'),
        ATTACHMENTS_LOCAL_DIR: path.join(tmpdir(), 'voxpery-live-e2e'),
        AUTH_RATE_LIMIT_MAX: '1000',
        // Lets each test visitor sign up from its own address; see newVisitor in the spec.
        TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
        // A developer's root .env is loaded for anything not set here: keep mail, CAPTCHA and
        // Google sign-in out of the test.
        SMTP_HOST: '',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
        TURNSTILE_SECRET_KEY: '',
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
        EMAIL_VERIFICATION_REQUIRED: 'false',
        REGISTRATION_MODE: 'open',
      },
    },
    {
      command: 'npx vite --host 127.0.0.1 --port 5273 --strictPort',
      url: webUrl,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { VITE_API_URL: apiUrl, VITE_TURNSTILE_SITE_KEY: '' },
    },
  ],
})
