import fs from "node:fs/promises";
import path from "node:path";

import type {ElectronApplication} from "@playwright/test";

import {test as base, expect} from "./lib/fixtures.ts";
import * as stand_ins from "./lib/stand_ins.ts";

const saved_state = {
    bounds: {x: 120, y: 90, width: 800, height: 500},
    is_maximized: true,
    is_full_screen: false,
};

const test = base.extend<{saved_window: unknown}>({
    saved_window: [undefined, {option: true}],
    async user_data_directory({user_data_directory, saved_window}, use) {
        if (saved_window !== undefined) {
            await fs.writeFile(window_file(user_data_directory), JSON.stringify(saved_window));
        }
        await use(user_data_directory);
    },
});

function window_file(user_data_directory: string): string {
    return path.join(user_data_directory, "state", "window.json");
}

// The app does this work when the window appears, which a test must not let
// happen.
async function pretend_to_show_window(app: ElectronApplication): Promise<void> {
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.emit("show");
    });
}

test("the app remembers where the user puts the window", async ({
    app,
    shell,
    user_data_directory,
}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    await pretend_to_show_window(app);
    const bounds = {x: 130, y: 110, width: 700, height: 450};
    await app.evaluate(({BrowserWindow}, new_bounds) => {
        BrowserWindow.getAllWindows()[0]!.setBounds(new_bounds);
    }, bounds);
    async function read_window_file(): Promise<unknown> {
        try {
            return JSON.parse(await fs.readFile(window_file(user_data_directory), "utf8"));
        } catch {
            return undefined;
        }
    }
    await expect
        .poll(read_window_file)
        .toEqual({bounds, is_maximized: false, is_full_screen: false});
});

test.describe("with a saved position", () => {
    test.use({saved_window: saved_state});

    test("the window returns to it", async ({app, shell}) => {
        await expect(shell.getByRole("main")).toBeAttached();
        const is_shown = await stand_ins.record_window_shown(app);
        const calls = await app.evaluateHandle(({BrowserWindow}) => {
            const new_calls: string[] = [];
            const window = BrowserWindow.getAllWindows()[0]!;
            window.maximize = () => {
                new_calls.push("maximize");
            };
            window.setFullScreen = () => {
                new_calls.push("full screen");
            };
            return new_calls;
        });
        expect(
            await app.evaluate(({BrowserWindow}) =>
                BrowserWindow.getAllWindows()[0]!.getNormalBounds(),
            ),
        ).toEqual(saved_state.bounds);
        // Maximizing a hidden window would show it.
        expect(await calls.jsonValue()).toEqual([]);
        await pretend_to_show_window(app);
        expect(await calls.jsonValue()).toEqual(["maximize"]);
        expect(await is_shown()).toBe(false);
    });
});

test.describe("with a damaged file", () => {
    test.use({saved_window: {bounds: {x: "left"}}});

    test("the window has its normal size", async ({app, shell, app_errors}) => {
        app_errors.expect("window.json is damaged.");
        await expect(shell.getByRole("main")).toBeAttached();
        const {size, normal_size} = await app.evaluate(({BrowserWindow}) => {
            const [window] = BrowserWindow.getAllWindows();
            // macOS makes a window smaller if the screen is too small for it.
            const normal_window = new BrowserWindow({show: false, width: 1100, height: 720});
            const sizes = {size: window!.getSize(), normal_size: normal_window.getSize()};
            normal_window.destroy();
            return sizes;
        });
        expect(size[0]).toBe(normal_size[0]);
        // The Dock can change its height between the two windows.
        expect(Math.abs(size[1]! - normal_size[1]!)).toBeLessThan(20);
    });
});
