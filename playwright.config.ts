import { defineConfig, devices } from "@playwright/test";
import { loadEnvFiles } from "./tests/db-utils";
import { getE2EDatabaseUrl } from "./tests/e2e/db";

loadEnvFiles();

const e2ePort = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  globalSetup: "./tests/e2e/global-setup.ts",
  webServer: {
    command: `npm run start -- -p ${e2ePort}`,
    url: `${baseURL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      DATABASE_URL: getE2EDatabaseUrl(),
      AUTH_COOKIE_SECURE: "false",
    },
  },
});
