import fs from "node:fs";

// Names the file that exists after the app has failed to start once in this
// test run.
export const FAILED_START_VARIABLE = "ZULIP_TEST_FAILED_START_FILE";

// Starts the app, unless it has already failed to start in this test run.
// Whatever is wrong would fail every other test too, and on macOS each one
// would show an alert on the screen of the person who runs the tests.
export async function start_once_if_broken<App>(start: () => Promise<App>): Promise<App> {
    const file_path = process.env[FAILED_START_VARIABLE];
    if (file_path === undefined) {
        throw new Error("The global setup of the tests did not run.");
    }
    if (fs.existsSync(file_path)) {
        throw new Error("Not starting the app, because it failed to start in another test.");
    }
    try {
        return await start();
    } catch (error) {
        fs.writeFileSync(file_path, "");
        throw error;
    }
}
