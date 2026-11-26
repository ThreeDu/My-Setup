// UI smoke tests: chạy ui/ trong Chromium với backend Tauri giả lập (tests/tauri-mock.js)
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { browserName: 'chromium', viewport: { width: 980, height: 760 } },
});
