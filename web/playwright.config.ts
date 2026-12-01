import { defineConfig, devices } from "@playwright/test";
import { API_PORT, API_URL, APP_PORT, APP_URL } from "./e2e/env";

// T44 (decided 2026-11-30): the browser and accessibility pass's end-to-end suite, run locally (`npm run e2e`), not in
// CI. It starts the API on its own database (e2e/start-api.mjs; needs Docker's MySQL running) and the built app (vite
// preview, forwarding /v1), seeds data (e2e/global-setup.ts), then checks every screen in Chrome and Edge as
// installed, and in Playwright's Firefox and WebKit (an approximation of Safari, not Safari itself).
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1, // one shared, seeded database; tests that add data (bookings) pick dates that leave the others unaffected
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  timeout: 60_000,
  use: {
    baseURL: APP_URL,
    ignoreHTTPSErrors: true, // the local self-signed certificate (vite.config.ts)
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"], channel: "chrome" } },
    { name: "edge", use: { ...devices["Desktop Edge"], channel: "msedge" } },
    // Playwright's Firefox build crashes now and then on Windows ("Page crashed", about 1 test in 30, at random pages;
    // found in T44), so its tests get retries; real Firefox is in docs/manual-checks.md.
    { name: "firefox", use: { ...devices["Desktop Firefox"] }, retries: 2 },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile-webkit", use: { ...devices["iPhone 15"] } },
  ],
  webServer: [
    {
      command: "node e2e/start-api.mjs",
      url: `${API_URL}/health`,
      timeout: 240_000,
      reuseExistingServer: false,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: `npx vite build && npx vite preview --port ${APP_PORT} --strictPort`,
      url: APP_URL,
      ignoreHTTPSErrors: true,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { BOOKING_API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
