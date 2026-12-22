import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {type ElectronApplication, type Page, _electron, test as base} from "@playwright/test";

import type {Settings} from "../../../src/shared/settings.ts";

import {start_once_if_broken} from "./failed_start.ts";

const REPOSITORY_ROOT = path.join(import.meta.dirname, "../../..");

type Fixtures = {
    // The settings that the app starts with.  Override with test.use().
    saved_settings: Partial<Settings>;
    // Leave out only if something else keeps the window hidden.
    is_hidden_switch_used: boolean;
    user_data_directory: string;
    app: ElectronApplication;
    shell: Page;
};

// Runs the built app with a new data directory for each test.  The window
// stays hidden, so that a test run does not take over the computer.
export const test = base.extend<Fixtures>({
    saved_settings: [{}, {option: true}],
    is_hidden_switch_used: [true, {option: true}],
    async user_data_directory({saved_settings}, use) {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zulip-desktop-test-"));
        await fs.mkdir(path.join(directory, "state"));
        await fs.writeFile(
            path.join(directory, "state", "settings.json"),
            JSON.stringify(saved_settings),
        );
        await use(directory);
        await fs.rm(directory, {recursive: true, force: true});
    },
    async app({user_data_directory, is_hidden_switch_used}, use) {
        const switches = test_switches(user_data_directory).filter(
            (item) => is_hidden_switch_used || item !== "--hidden",
        );
        const app = await start_once_if_broken(async () =>
            _electron.launch({args: [...switches, REPOSITORY_ROOT]}),
        );
        await use(app);
        // Quitting normally can take a minute on a busy computer, because
        // Chromium waits for threads with a low priority.
        const closed = app.waitForEvent("close");
        app.process().kill("SIGKILL");
        await closed;
    },
    async shell({app}, use) {
        await use(await app.firstWindow());
    },
});

export function test_switches(user_data_directory: string): string[] {
    return [
        `--user-data-dir=${user_data_directory}`,
        "--hidden",
        // Chromium encrypts cookies with a key from the keychain.  A test must
        // not touch the developer's own.
        "--use-mock-keychain",
        "--password-store=basic",
    ];
}

// Notices when the app shows its window, and keeps the window hidden.  A test
// must never take over the screen of the person who runs it.
export async function record_window_shown(
    app: ElectronApplication,
): Promise<() => Promise<boolean>> {
    const record = await app.evaluateHandle(({BrowserWindow}) => {
        const new_record = {is_shown: false};
        BrowserWindow.getAllWindows()[0]!.show = () => {
            new_record.is_shown = true;
        };
        return new_record;
    });
    return async () => record.evaluate(({is_shown}) => is_shown);
}

export {expect} from "@playwright/test";
