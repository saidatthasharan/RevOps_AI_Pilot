import { defineConfig, devices } from "@playwright/test";

const baseURL =
  process.env.REVPILOT_E2E_BASE_URL ??
  (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : undefined);

if (!baseURL) {
  throw new Error("Set REPLIT_DEV_DOMAIN or REVPILOT_E2E_BASE_URL to the running RevPilot development preview.");
}

const parsedBaseURL = new URL(baseURL);
const isDevelopmentHost =
  parsedBaseURL.hostname === "localhost" ||
  parsedBaseURL.hostname === "127.0.0.1" ||
  parsedBaseURL.hostname.endsWith(".replit.dev");
if (!isDevelopmentHost) {
  throw new Error("RevPilot E2E browser tests may only target localhost or a Replit development host.");
}
if (!process.env.CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_")) {
  throw new Error("RevPilot E2E browser tests require Clerk development test keys.");
}

export default defineConfig({
  testDir: ".",
  testMatch: ["clerk.setup.ts", "approval.e2e.spec.ts"],
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  projects: [
    {
      name: "clerk-setup",
      testMatch: "clerk.setup.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      testMatch: "approval.e2e.spec.ts",
      dependencies: ["clerk-setup"],
      use: {
        ...devices["Desktop Chrome"],
        baseURL,
        launchOptions: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE
          ? { executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE }
          : undefined,
      },
    },
  ],
});
