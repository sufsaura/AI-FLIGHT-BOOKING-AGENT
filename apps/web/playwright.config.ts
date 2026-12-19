import { defineConfig } from '@playwright/test';

// Expects the API (with AI_PROVIDER=offline) on :4000 and the web app on :3000.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.WEB_URL ?? 'http://localhost:3000',
    channel: process.env.PW_CHANNEL ?? 'chrome',
    viewport: { width: 1280, height: 860 },
    screenshot: 'only-on-failure',
  },
});
