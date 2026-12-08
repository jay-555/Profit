const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './specs',
  timeout: 30000,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list'], ['json', { outputFile: require('node:path').resolve(__dirname, '../test-results/phase9-browser.json') }], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://127.0.0.1:4200',
    browserName: 'chromium',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  webServer: {
    command: 'npm start -- --configuration browserFixture --host 127.0.0.1 --port 4200',
    cwd: require('node:path').resolve(__dirname, '..'),
    url: 'http://127.0.0.1:4200/login',
    reuseExistingServer: false,
    timeout: 120000
  }
});
