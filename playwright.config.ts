import { existsSync } from 'node:fs';
import process, { env } from 'node:process';
import { defineConfig, devices } from '@playwright/test';

// Same source the dev server reads (`@ngx-env/builder`); variables already in the environment win.
if (existsSync('.env')) process.loadEnvFile('.env');

const localUrl = 'http://127.0.0.1:4200';
const remoteUrl = env['PLAYWRIGHT_BASE_URL'];
const isCI = !!env['CI'];

export default defineConfig({
  testDir: './e2e',

  fullyParallel: false,
  forbidOnly: isCI,
  failOnFlakyTests: isCI,

  // A flaky test already fails the run in CI, so extra retries only burn time; one keeps the trace.
  retries: isCI ? 1 : 0,
  // A broken shared helper fails every test: stop early instead of retrying all of them.
  maxFailures: isCI ? 5 : 0,
  workers: isCI ? 1 : undefined,

  reporter: 'html',

  use: {
    baseURL: remoteUrl ?? localUrl,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
  ],

  webServer: remoteUrl
    ? undefined
    : {
        command:
          'pnpm exec ng serve --host 127.0.0.1 --port 4200',

        url: localUrl,

        reuseExistingServer: !isCI,

        timeout: 120_000,

        stdout: 'pipe',
        stderr: 'pipe',
      },
});
