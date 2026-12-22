import type {Page} from "@playwright/test";

import {expect, record_window_shown, test, wait_for_page} from "./lib/fixtures.ts";

test.use({organization_names: ["First", "Second"]});

// Only call this while notifications are denied, or a real one appears on the
// screen of the person who runs the tests.
async function send_denied_notification(page: Page): Promise<unknown> {
    return page.evaluate(
        async () =>
            new Promise((resolve) => {
                const {title} = electron_bridge.new_notification(
                    "Title",
                    {body: "Body"},
                    (type) => {
                        resolve({title, type});
                        return true;
                    },
                );
            }),
    );
}

test("Do Not Disturb stops notifications without changing the setting", async ({
    app,
    shell,
    servers,
}) => {
    const page = await wait_for_page(app, servers[0]!.url);
    const permission = async (): Promise<string> => page.evaluate(() => Notification.permission);
    expect(await permission()).toBe("granted");

    await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: true}));
    expect(await permission()).toBe("denied");
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.show_notifications).toBe(true);
    // The web app hears that this notification was not shown.
    expect(await send_denied_notification(page)).toEqual({title: "Title", type: "error"});

    await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: false}));
    expect(await permission()).toBe("granted");
});

test("clicking a silent notification shows its organization", async ({app, shell, servers}) => {
    await wait_for_page(app, servers[0]!.url);
    const page = await wait_for_page(app, servers[1]!.url);
    const is_window_shown = await record_window_shown(app);
    await shell.getByRole("button", {name: "Add organization"}).click();

    // A real notification would appear on the screen of the person who runs the
    // tests, so replace the class that the preload script uses.
    async function run_in_preload_world(code: string): Promise<unknown> {
        return app.evaluate(
            async ({webContents}, options) => {
                const preload_world = 999;
                const result: unknown = await webContents
                    .getAllWebContents()
                    .find((contents) => contents.getURL().startsWith(options.url))!
                    .executeJavaScriptInIsolatedWorld(preload_world, [{code: options.code}]);
                return result;
            },
            {url: servers[1]!.url, code},
        );
    }
    await run_in_preload_world(`
        globalThis.Notification = class extends EventTarget {
            constructor(title, options) {
                super();
                Object.assign(this, options);
                this.title = title;
                globalThis.last_notification = this;
            }
        };
        undefined;
    `);
    const events = await page.evaluateHandle(() => {
        const types: string[] = [];
        electron_bridge.new_notification("Title", {body: "Body"}, (type) => {
            types.push(type);
            return true;
        });
        return types;
    });
    // The web app plays the sound.
    expect(await run_in_preload_world("last_notification.silent")).toBe(true);
    await run_in_preload_world('last_notification.dispatchEvent(new Event("click")); 0');

    await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
        "aria-current",
        "true",
    );
    await expect(shell.getByLabel("Organization URL")).toBeHidden();
    expect(await is_window_shown()).toBe(true);
    expect(await events.jsonValue()).toEqual(["click"]);
});
