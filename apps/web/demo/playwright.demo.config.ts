import { defineConfig } from '@playwright/test';

// Founder demonstration run: records a video and screenshots of every journey.
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.demo\.ts/,
  timeout: 180_000,
  workers: 1,
  reporter: [['list']],
  outputDir: process.env.DEMO_OUT ?? '/tmp/demo-out',
  use: {
    baseURL: 'http://localhost:3000',
    channel: 'chrome',
    viewport: { width: 1280, height: 860 },
    video: { mode: 'on', size: { width: 1280, height: 860 } },
    launchOptions: { slowMo: 150 },
  },
});
