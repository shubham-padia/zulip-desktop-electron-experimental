import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";

import {REPOSITORY_ROOT, expect, test, test_switches} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test("shell cannot use Node.js or leave its page", async ({app, shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    expect(await shell.evaluate(() => "process" in window || "require" in window)).toBe(false);

    const opened_links = await stand_ins.record_opened_links(app);
    const url = shell.url();
    await shell.evaluate(() => {
        window.open("https://example.com/");
        window.location.assign("https://example.com/");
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
    const is_window_shown = await stand_ins.record_window_shown(app);
    const executable = await app.evaluate(() => process.execPath);
    const second_copy = spawnSync(
        executable,
        [...test_switches(user_data_directory), path.join(import.meta.dirname, "../..")],
        {timeout: 10_000},
    );
    expect(second_copy.status).toBe(0);
    expect(await is_window_shown()).toBe(false);
});

test("a second copy of the app exits when it cannot write to its folder", async ({
    app,
    shell,
    user_data_directory,
}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    await expect(shell.getByRole("main")).toBeAttached();
    const executable = await app.evaluate(() => process.execPath);
    await fs.chmod(user_data_directory, 0o500);
    try {
        const second_copy = spawnSync(
            executable,
            [...test_switches(user_data_directory), REPOSITORY_ROOT],
            {encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL"},
        );
        expect(second_copy.stderr).not.toContain("EACCES");
        expect(second_copy.status).toBe(0);
    } finally {
        await fs.chmod(user_data_directory, 0o700);
    }
});

test("the app reports that it cannot write to its folder", async ({user_data_directory}) => {
    test.skip(process.platform === "win32", "Windows ignores the mode of a folder");
    const electron_path = String(createRequire(import.meta.url)("electron"));
    await fs.chmod(user_data_directory, 0o500);
    try {
        // Playwright expects that the app keeps running.
        const app = spawnSync(
            electron_path,
            [...test_switches(user_data_directory), REPOSITORY_ROOT],
            {encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL"},
        );
        expect(app.stderr).toContain("EACCES");
        expect(app.status).toBe(1);
    } finally {
        await fs.chmod(user_data_directory, 0o700);
    }
});

test("the shell comes back after a crash", async ({app, shell, app_errors}) => {
    app_errors.expect("The shell stopped working (");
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
    await page_helpers.crash_page(await page_helpers.get_web_contents(app, "app://shell"));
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

test("the shell only appears in the theme that the user chose", async ({shell}) => {
    await expect(shell.getByRole("main")).toBeAttached();
    // Whatever the theme of the desktop is, this finds a shell without one.
    await shell.evaluate(async () => desktop_app.update_settings({theme: "dark"}));
    await shell.addInitScript(() => {
        const other_themes: string[] = [];
        Object.assign(window, {other_themes});
        const look = (): void => {
            const {theme} = document.documentElement.dataset;
            if (document.body?.checkVisibility() && theme !== "dark") {
                other_themes.push(theme ?? "automatic");
            }
        };
        new MutationObserver(look).observe(document, {
            attributes: true,
            childList: true,
            subtree: true,
        });
    });

    await shell.reload();

    await expect(shell.getByRole("main")).toBeVisible();
    const other_themes = await shell.evaluate((): unknown => Reflect.get(window, "other_themes"));
    expect(other_themes).toEqual([]);
});
