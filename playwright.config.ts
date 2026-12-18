import { defineConfig, devices } from "@playwright/test";

// E2E runs against a local portal (next start on 3001) and the synthetic fixture.
// globalSetup re-seeds only the synthetic "(portal test)" tenants. Uses installed Chrome.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: ".data/e2e-results",
  use: { baseURL: process.env.PORTAL_E2E_BASE_URL ?? "http://localhost:3001", channel: "chrome", actionTimeout: 20_000, navigationTimeout: 30_000, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1440, height: 900 } } },
  ],
  webServer: process.env.PORTAL_E2E_BASE_URL ? undefined : { command: "npm run start -- -p 3001", url: "http://localhost:3001", reuseExistingServer: true, timeout: 120_000 },
});
