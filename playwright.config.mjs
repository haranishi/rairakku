import { defineConfig, devices } from '@playwright/test';

// The site is plain static files served from the repo root (Vercel serves it the
// same way, minus cleanUrls). A stdlib http.server is enough and needs no deps.
const PORT = 4173;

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
