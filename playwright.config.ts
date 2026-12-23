import {defineConfig} from "@playwright/test";

// GitHub's computers sometimes stand still for half a minute.
const is_github = process.env["CI"] !== undefined;

export default defineConfig({
    testDir: "tests/e2e",
    globalSetup: "./tests/e2e/lib/global_setup.ts",
    projects: [
        {
            name: "source",
            testMatch: "**/*.spec.ts",
            testIgnore: ["**/packaged_app.spec.ts", "**/wayland.spec.ts", "**/keyboard.spec.ts"],
        },
        {name: "wayland", testMatch: "**/wayland.spec.ts"},
        // Takes the focus from the person at the computer.
        {name: "keyboard", testMatch: "**/keyboard.spec.ts"},
        {name: "package", testMatch: "**/packaged_app.spec.ts"},
    ],
    // Each worker runs a whole copy of the app.
    workers: 2,
    timeout: is_github ? 150_000 : 60_000,
    expect: {timeout: is_github ? 45_000 : 15_000},
    forbidOnly: is_github,
    reporter: "list",
});
