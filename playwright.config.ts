import { defineConfig } from "@playwright/test";

/**
 * Two runs of the browser tests, both with the fake model (`--mode e2e`):
 * - `dev`: every test, against the dev server.
 * - `built`: the Python and browser-support tests again, against the minified production build:
 *   code moved into the Python sandbox can work in dev and break once bundled (it happened:
 *   2026-11-30), the early browser check in index.html must survive the build, and the Network and
 *   Compare pages are separate entries in the build.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 20_000,
  projects: [
    { name: "dev", use: { baseURL: "http://localhost:5174" } },
    { name: "built", testMatch: /(checks|browser-support|network|compare|about)\.spec\.ts/, use: { baseURL: "http://localhost:5175" } },
  ],
  webServer: [
    {
      command: "npx vite --mode e2e --port 5174 --strictPort",
      url: "http://localhost:5174",
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "npx vite build --mode e2e --outDir dist-e2e --emptyOutDir --logLevel warn && npx vite preview --mode e2e --outDir dist-e2e --port 5175 --strictPort",
      url: "http://localhost:5175",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
