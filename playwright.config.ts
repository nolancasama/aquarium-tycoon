import { existsSync, statSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// BASE_URL=http://127.0.0.1:5320 runs against a dev server instead of the built preview.
const external = process.env.BASE_URL;
const worktree = existsSync(".git") && statSync(".git").isFile();
const port = Number(process.env.PREVIEW_PORT ?? (worktree ? 4277 : 4177));
const baseURL = external || `http://127.0.0.1:${port}`;

export default defineConfig({
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: Number(process.env.PW_WORKERS ?? 1),
  retries: process.env.CI ? 1 : 0,
  timeout: 240_000,
  reporter: "line",
  globalSetup: "./tests/support/global-setup.ts",
  use: {
    ...devices["Desktop Chrome"],
    channel: "chromium",
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      args: process.env.CB_SWIFTSHADER === "1"
        ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : []
    }
  },
  webServer: external
    ? undefined
    : {
        command: `npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000
      },
  projects: [
    { name: "functional", testDir: "./tests/e2e" },
    { name: "visual", testDir: "./tests/visual" },
    { name: "perf", testDir: "./tests/perf" },
    { name: "soak", testDir: "./tests/soak" }
  ]
});
