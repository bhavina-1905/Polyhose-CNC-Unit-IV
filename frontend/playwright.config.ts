import { defineConfig } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Use whichever Chromium build is already in the Playwright cache (no download needed).
function cachedChromium(): string | undefined {
  const base = join(homedir(), '.cache/ms-playwright')
  if (!existsSync(base)) return undefined
  const dir = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse().find((d) => existsSync(join(base, d, 'chrome-linux64/chrome')))
  return dir ? join(base, dir, 'chrome-linux64/chrome') : undefined
}

export default defineConfig({
  testDir: '.',
  testMatch: ['src/tests/**/*.spec.ts', 'e2e/**/*.spec.ts'],
  globalSetup: './e2e/global-setup.ts',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5173',
    storageState: 'e2e/.auth.json', // signed-in session created by global setup
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: cachedChromium(), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] },
  },
  webServer: process.env.E2E_BASE_URL ? undefined : { command: 'npm run dev', url: 'http://127.0.0.1:5173', reuseExistingServer: true, timeout: 60_000 },
})
