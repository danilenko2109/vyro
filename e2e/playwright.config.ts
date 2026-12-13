import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against a running stack (API, worker and web; see README "Running locally").
 * They create their own uniquely named users and data, so they can run against a dev database repeatedly.
 *
 *   E2E_WEB_URL      default http://localhost:5173
 *   E2E_API_URL      default http://localhost:4000
 *   DATABASE_URL     used only to confirm test users' email addresses and grant staff roles in setup
 *                    (default: the built-in local database started by `pnpm start`)
 *   E2E_CHROME_PATH  optional: use an installed Chrome instead of Playwright's bundled browser
 */
export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_WEB_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    launchOptions: process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH, args: ['--no-sandbox'] } : {},
  },
});
