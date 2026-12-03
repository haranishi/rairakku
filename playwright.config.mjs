import { defineConfig, devices } from '@playwright/test';

// Loopback-only static preview + contact receipt API. Test receipts are isolated.
// 4173 is a common default (vite preview等) — 他プロセスが専有していると
// reuseExistingServerがそれを掴んで全テストが404になるので、環境変数で逃がせるようにする。
const PORT = Number(process.env.RAIRAKKU_TEST_PORT || 4173);

export default defineConfig({
  testDir: './tests',
  testIgnore: ['**/unit/**', '**/runtime/**', ...(process.env.PERF ? [] : ['**/motion-perf.spec.mjs'])],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // The site has no dark mode; pin locale/timezone so text metrics are stable.
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit-mobile', use: { ...devices['iPhone 13'] }, testMatch: /(ads-conversion|lp-draft|contact-quick|site-improvements|security-headers|mobile|motion-engine|motion-hero|motion-scenes|motion-pages)\.spec\.mjs/ },
  ],
  webServer: {
    command: `RAIRAKKU_PORT=${PORT} RAIRAKKU_LOCAL_DATA=.local/test-${PORT} node scripts/local-server.mjs`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    stdout: 'ignore',
  },
});
