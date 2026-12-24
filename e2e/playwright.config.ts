import { defineConfig, devices } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// e2e/package.json 为 type:module，__dirname 需由 import.meta.url 推导。
const currentDir = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(currentDir, '..')
const fixtureRoot = path.resolve(currentDir, '.tmp-root')
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH

export default defineConfig({
  testDir: './specs',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 10_000
  },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalSetup: path.resolve(currentDir, 'global-setup.ts'),

  use: {
    baseURL: 'http://127.0.0.1:5173',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    launchOptions: executablePath ? { executablePath } : undefined,
    viewport: { width: 1440, height: 900 }
  },

  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 }
      }
    }
  ],

  webServer: [
    {
      // 本地 Node API 服务：托管独立的 fixture 根目录，绝不以仓库源码为根。
      command: `node scripts/standalone-server.mjs --root "${fixtureRoot}" --addr 127.0.0.1:18090`,
      cwd: projectRoot,
      url: 'http://127.0.0.1:18090/api/list?path=/',
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe'
    },
    {
      command: 'pnpm --filter kexplorer-web dev',
      cwd: projectRoot,
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe'
    }
  ]
})
