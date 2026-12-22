import type {ElectronApplication} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";

test("closing the window keeps the app running", async ({app, shell}) => {
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.close();
    });
    await expect(shell.getByRole("heading")).toBeAttached();
});

test("closing the window lets macOS show it again", async ({app}) => {
    test.skip(process.platform !== "darwin", "Only macOS can hide an app");
    await app.firstWindow();
    const is_app_hidden = await app.evaluate(({app: electron_app, BrowserWindow}) => {
        let is_hidden = false;
        electron_app.hide = () => {
            is_hidden = true;
        };
        BrowserWindow.getAllWindows()[0]!.close();
        return is_hidden;
    });
    expect(is_app_hidden).toBe(true);
});

test("closing a full screen window hides it at once", async ({app}) => {
    test.skip(process.platform === "darwin", "macOS has to leave full screen first");
    await app.firstWindow();
    const calls = await app.evaluate(({BrowserWindow}) => {
        const window = BrowserWindow.getAllWindows()[0]!;
        const new_calls: string[] = [];
        window.isFullScreen = () => true;
        window.setFullScreen = (is_full_screen) => {
            new_calls.push(`setFullScreen(${is_full_screen})`);
        };
        window.hide = () => {
            new_calls.push("hide()");
        };
        window.close();
        return new_calls;
    });
    // Otherwise, Linux shows the window again without its title bar.
    expect(calls).toEqual(["hide()"]);
});

test.describe("next to another window on Windows", () => {
    test.skip(process.platform !== "win32", "Other systems choose the next window themselves");

    // Closes the app's window and returns whether the other one has the
    // keyboard.
    async function close_next_to_other_window(
        app: ElectronApplication,
        {focused}: {focused: "app" | "other"},
    ): Promise<boolean> {
        await app.firstWindow();
        return app.evaluate(({BrowserWindow}, focused_window) => {
            const window = BrowserWindow.getAllWindows()[0]!;
            const lower_window = new BrowserWindow({show: false});
            const other_window = new BrowserWindow({show: false});
            lower_window.show();
            const windows =
                focused_window === "app" ? [other_window, window] : [window, other_window];
            for (const next_window of windows) {
                next_window.show();
            }
            window.close();
            return !window.isVisible() && other_window.isFocused();
        }, focused);
    }

    test("closing the window gives the keyboard to the next one", async ({app}) => {
        expect(await close_next_to_other_window(app, {focused: "app"})).toBe(true);
    });

    test("closing the window from the taskbar leaves the keyboard where it is", async ({app}) => {
        expect(await close_next_to_other_window(app, {focused: "other"})).toBe(true);
    });
});

test.describe("with quit_on_close", () => {
    test.use({saved_settings: {quit_on_close: true}});

    test("closing the window quits the app", async ({app, shell}) => {
        await expect(shell.getByRole("heading")).toBeAttached();
        await app.evaluate(
            async ({app: electron_app, BrowserWindow}) =>
                new Promise<void>((resolve) => {
                    electron_app.on("will-quit", (event) => {
                        // Stay, so that the test can get this answer.
                        event.preventDefault();
                        resolve();
                    });
                    BrowserWindow.getAllWindows()[0]!.close();
                }),
        );
    });
});

test.describe("with start_hidden", () => {
    test.use({saved_settings: {start_hidden: true}, is_hidden_switch_used: false});

    test("the app starts without showing its window", async ({app, shell}) => {
        await expect(shell.getByRole("heading")).toBeAttached();
        expect(
            await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.isVisible()),
        ).toBe(false);
    });
});
