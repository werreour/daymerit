import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
const release = process.env.DAYMERIT_RELEASE_TESTS === '1';
if (
  release &&
  !['index.html', 'version.json', 'sw.js', 'app.js'].every((path) => existsSync(`dist/${path}`))
) {
  throw Error('Missing prebuilt release assets');
}
export default defineConfig({
  retries: release ? 2 : 0,
  forbidOnly: release,
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    launchOptions: {
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'],
    },
    baseURL: 'http://127.0.0.1:8770',
    trace: 'retain-on-failure',
  },
  outputDir: 'output/playwright/test-results',
  reporter: [['list'], ['html', { outputFolder: 'output/playwright/report', open: 'never' }]],
  webServer: {
    command: release ? 'npm run dev:test' : 'npm run build && npm run dev:test',
    url: 'http://127.0.0.1:8770',
    env: { PORT: '8770', PUBLIC_URL: 'http://127.0.0.1:8770', INFO_URL: 'http://127.0.0.1:8771' },
    reuseExistingServer: false,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
