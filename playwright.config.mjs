import { defineConfig, devices } from '@playwright/test';

// The site is plain static files served from the repo root (Vercel serves it the
// same way, minus cleanUrls). A stdlib http.server is enough and needs no deps.
// 4173 is a common default (vite preview等) — 他プロセスが専有していると
// reuseExistingServerがそれを掴んで全テストが404になるので、環境変数で逃がせるようにする。
const PORT = Number(process.env.RAIRAKKU_TEST_PORT || 4173);

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // The site has no dark mode; pin locale/timezone so text metrics are stable.
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `python3 -m http.server ${PORT} --bind 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    stdout: 'ignore',   // http.server logs one line per asset; it drowns the report
  },
});
