import {spawnSync} from "node:child_process";
import path from "node:path";

import {
    expect,
    record_opened_links,
    record_window_shown,
    test,
    test_switches,
} from "./lib/fixtures.ts";

test("shell cannot use Node.js or leave its page", async ({app, shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    expect(await shell.evaluate(() => "process" in window || "require" in window)).toBe(false);

    const opened_links = await record_opened_links(app);
    const url = shell.url();
    await shell.evaluate(() => {
        window.open("https://example.com/");
        location.assign("https://example.com/");
    });
    // There is no event for a blocked navigation.  This goes through the
    // main process, so it finishes after the navigation was blocked.
    expect(await app.evaluate(({webContents}) => webContents.getAllWebContents().length)).toBe(1);
    expect(shell.url()).toBe(url);
    expect(await opened_links()).toEqual(["https://example.com/"]);
});

// Otherwise, the organization list could not come back once a page covers the
// whole window.  Playwright makes every page visible, so a test cannot see that.
test("the shell goes on when a page covers it", async ({app, shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    const is_throttled = await app.evaluate(({BrowserWindow}) =>
        BrowserWindow.getAllWindows()[0]!.webContents.getBackgroundThrottling(),
    );
    expect(is_throttled).toBe(false);
});

test("a second copy of the app exits", async ({app, shell, user_data_directory}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    const is_window_shown = await record_window_shown(app);
    const executable = await app.evaluate(() => process.execPath);
    const second_copy = spawnSync(
        executable,
        [...test_switches(user_data_directory), path.join(import.meta.dirname, "../..")],
        {timeout: 10_000},
    );
    expect(second_copy.status).toBe(0);
    expect(await is_window_shown()).toBe(false);
});

test("the shell comes back after a crash", async ({app, shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    const has_content = async (): Promise<boolean> =>
        app.evaluate(async ({BrowserWindow}) => {
            const contents = BrowserWindow.getAllWindows()[0]!.webContents;
            if (contents.isCrashed()) {
                return false;
            }
            const has_elements: unknown = await contents.executeJavaScript(
                "document.body.childElementCount > 0",
            );
            return has_elements === true;
        });
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer();
    });
    await expect
        .poll(async () =>
            app.evaluate(({BrowserWindow}) =>
                BrowserWindow.getAllWindows()[0]!.webContents.isCrashed(),
            ),
        )
        .toBe(true);
    await expect.poll(has_content).toBe(true);
});

test("the window has the color of the theme while it loads", async ({app, shell}) => {
    const window_color = async (): Promise<string> =>
        app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor());
    await shell.evaluate(async () => desktop_app.update_settings({theme: "dark"}));
    await expect.poll(window_color).toBe("#383267");
    await shell.evaluate(async () => desktop_app.update_settings({theme: "light"}));
    await expect.poll(window_color).toBe("#2A264A");
});
