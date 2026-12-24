import fs from "node:fs/promises";
import path from "node:path";

import type {ElectronApplication, Page} from "@playwright/test";

import * as message_dialog from "../../src/main/message_dialog.ts";

import type {FakeZulipServer} from "./lib/fake_zulip_server.ts";
import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["Example"]});

test("the user can change how organizations look", async ({
    app,
    servers,
    shell,
    user_data_directory,
}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const body = page.locator("body");
    await shell.getByRole("button", {name: "Settings", exact: true}).click();
    await shell.getByRole("button", {name: "Advanced"}).click();
    const set_css = async (file_name: string, color: string): Promise<void> => {
        const css_path = path.join(user_data_directory, file_name);
        await fs.writeFile(css_path, `body { background-color: ${color} !important; }`);
        await stand_ins.answer_file_dialogs(app, css_path);
        await shell.getByRole("button", {name: /^(Select file|Change the CSS file)$/}).click();
    };
    await set_css("first.css", "rgb(1, 2, 3)");
    await expect(body).toHaveCSS("background-color", "rgb(1, 2, 3)");
    await page.reload();
    await expect(body).toHaveCSS("background-color", "rgb(1, 2, 3)");

    await set_css("second.css", "rgb(4, 5, 6)");
    await expect(body).toHaveCSS("background-color", "rgb(4, 5, 6)");

    // The last of two quick changes wins.
    await shell.evaluate(
        async (css_paths) => {
            await Promise.all(
                css_paths.map(async (css_path) =>
                    desktop_app.update_settings({custom_css_path: css_path}),
                ),
            );
        },
        ["second.css", "first.css", "second.css", "first.css"].map((file_name) =>
            path.join(user_data_directory, file_name),
        ),
    );
    await expect(body).toHaveCSS("background-color", "rgb(1, 2, 3)");

    const problem = shell.getByText("Zulip can't read this file");
    await expect(problem).toBeHidden();
    await fs.rm(path.join(user_data_directory, "first.css"));
    await shell.getByRole("button", {name: "Advanced"}).click();
    await expect(problem).toBeVisible();

    await shell.getByRole("button", {name: "Remove the CSS file"}).click();
    await expect(body).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("a page that changes before it has the CSS is no error", async ({
    app,
    servers,
    shell,
    user_data_directory,
}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    const insert_count = await contents.evaluateHandle((organization_contents) => {
        const count = {value: 0};
        const insert_css = organization_contents.insertCSS.bind(organization_contents);
        organization_contents.insertCSS = async (...args) => {
            count.value += 1;
            if (count.value === 1) {
                throw new Error("Render frame was disposed before the request completed");
            }
            return insert_css(...args);
        };
        return count;
    });
    const css_path = path.join(user_data_directory, "own.css");
    await fs.writeFile(css_path, "body { background-color: rgb(1, 2, 3); }");
    await shell.evaluate(
        async (own_path) => desktop_app.update_settings({custom_css_path: own_path}),
        css_path,
    );
    await expect.poll(async () => insert_count.evaluate(({value}) => value)).toBe(1);

    await page.reload();
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(1, 2, 3)");
});

test("the website's header stays hidden when a login page comes back", async ({
    app,
    servers,
    shell,
    user_data_directory,
}) => {
    const [server] = servers;
    const css_path = path.join(user_data_directory, "own.css");
    await fs.writeFile(css_path, "body { background-color: rgb(1, 2, 3); }");
    await shell.evaluate(
        async (own_path) => desktop_app.update_settings({custom_css_path: own_path}),
        css_path,
    );
    const page = await page_helpers.wait_for_page(app, server!.url);
    server!.page_html = `<div class="portico-wrap"><div class="header">Website</div>Log in</div>`;
    await page.goto(`${server!.url}/login/`);
    await expect(page.getByText("Website")).toBeHidden();

    // The error page and the next one each run in a new process.
    await server!.stop();
    await page.evaluate(() => {
        window.location.reload();
    });
    await expect(shell.getByRole("heading", {name: "Can't connect"})).toBeVisible();
    await server!.start();
    await shell.getByRole("button", {name: "Try now"}).click();
    await expect(page.getByText("Log in")).toBeVisible();
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(1, 2, 3)");
    await expect(page.getByText("Website")).toBeHidden();
});

test.describe("when the CSS file is gone", () => {
    test.use({organization_names: ["First", "Second"]});

    // Chooses a file that does not exist, and waits until every page has tried
    // to read it.
    async function choose_missing_css(
        shell: Page,
        servers: FakeZulipServer[],
        user_data_directory: string,
    ): Promise<string> {
        const css_path = path.join(user_data_directory, "missing.css");
        await shell.evaluate(
            async (missing_path) => desktop_app.update_settings({custom_css_path: missing_path}),
            css_path,
        );
        const log_path = path.join(user_data_directory, "state/logs/zulip.log");
        await expect
            .poll(async () => {
                const log = await fs.readFile(log_path, "utf8");
                return log.split("Could not use the custom CSS").length - 1;
            })
            .toBeGreaterThanOrEqual(servers.length);
        return css_path;
    }

    async function record_dialogs(app: ElectronApplication): Promise<() => Promise<string[]>> {
        const record = await app.evaluateHandle(({dialog}) => {
            const texts: string[] = [];
            Reflect.set(
                dialog,
                "showMessageBox",
                async (
                    _window: unknown,
                    options: Electron.MessageBoxOptions,
                ): Promise<Electron.MessageBoxReturnValue> => {
                    texts.push(options.message, options.detail ?? "");
                    return {response: 0, checkboxChecked: false};
                },
            );
            return texts;
        });
        return async () => record.jsonValue();
    }

    async function pretend_window_gets_focus(app: ElectronApplication): Promise<void> {
        await stand_ins.pretend_window_is_focused(app);
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows()[0]!.emit("focus");
        });
    }

    async function current_css_path(shell: Page): Promise<string | null> {
        const {settings} = await shell.evaluate(async () => desktop_app.get_state());
        return settings.custom_css_path;
    }

    test("the app stops using it and says so once, when the user is there", async ({
        app,
        servers,
        shell,
        user_data_directory,
        app_errors,
    }) => {
        app_errors.expect("Could not use the custom CSS");
        await Promise.all(servers.map(async ({url}) => page_helpers.wait_for_page(app, url)));
        const dialogs = await record_dialogs(app);
        const css_path = await choose_missing_css(shell, servers, user_data_directory);
        expect(await current_css_path(shell)).toBe(css_path);
        expect(await dialogs()).toEqual([]);

        await pretend_window_gets_focus(app);
        await expect
            .poll(dialogs)
            .toEqual([
                "Custom CSS file not found.",
                `Zulip stopped using ${message_dialog.isolate_in_dialog(css_path)}.`,
            ]);
        expect(await current_css_path(shell)).toBeNull();
    });

    test("the app uses it again if it is back when the user is there", async ({
        app,
        servers,
        shell,
        user_data_directory,
        app_errors,
    }) => {
        app_errors.expect("Could not use the custom CSS");
        const pages = await Promise.all(
            servers.map(async ({url}) => page_helpers.wait_for_page(app, url)),
        );
        const dialogs = await record_dialogs(app);
        const css_path = await choose_missing_css(shell, servers, user_data_directory);
        await fs.writeFile(css_path, "body { background-color: rgb(1, 2, 3) !important; }");

        await pretend_window_gets_focus(app);
        for (const page of pages) {
            await expect(page.locator("body")).toHaveCSS("background-color", "rgb(1, 2, 3)");
        }
        expect(await current_css_path(shell)).toBe(css_path);
        expect(await dialogs()).toEqual([]);
    });
});
