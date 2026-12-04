import { defineConfig } from '@playwright/test'
import { voiceDeclinedStorage } from './tests/fixtures/browser-voice-consent'

export default defineConfig({
  testDir: './tests/browser',
  testIgnore: ['community-cloud.spec.ts', 'account-cloud.spec.ts', 'ai-assistant.spec.ts', 'ai-voice.spec.ts'],
  fullyParallel: false,
  workers: 1,
  use: {
    storageState: voiceDeclinedStorage,
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    launchOptions: process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }
      : {},
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173/app/',
    reuseExistingServer: !process.env.CI,
  },
})
