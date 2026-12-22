import {defineConfig} from "@playwright/test";

export default defineConfig({
    testDir: "tests/e2e",
    globalSetup: "./tests/e2e/lib/global_setup.ts",
    testMatch: "**/*.spec.ts",
    // Each worker runs a whole copy of the app.
    workers: 2,
    timeout: 60_000,
    expect: {timeout: 15_000},
    forbidOnly: process.env["CI"] !== undefined,
    reporter: "list",
});
