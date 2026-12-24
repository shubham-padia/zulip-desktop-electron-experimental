import fs from "node:fs/promises";
import path from "node:path";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";

test.use({organization_names: ["Example"]});

test("shows the unread count until the page changes", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    await page.evaluate(() => {
        electron_bridge.send_event("total_unread_count", 2);
    });
    await expect(shell.getByRole("button", {name: /^.Example., 2 unread$/})).toBeVisible();

    await page.reload();
    await expect(shell.getByRole("button", {name: "Example", exact: true})).toBeVisible();
});

test("shortens a large unread count", async ({app, shell, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const count = shell.locator(".org .count");
    for (const [unread_count, text] of [
        [999, "999"],
        [1000, "1K+"],
        [25_999, "25K+"],
    ] as const) {
        await page.evaluate((new_count) => {
            electron_bridge.send_event("total_unread_count", new_count);
        }, unread_count);
        await expect(count).toHaveText(text);
    }
});

test("ignores invalid and unknown events", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("A page sent an invalid unread_count.");
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    await page.evaluate(() => {
        electron_bridge.send_event("total_unread_count", 1);
        electron_bridge.send_event("total_unread_count", "2");
        electron_bridge.send_event("unknown_event");
    });
    await expect(shell.getByRole("button", {name: /^.Example., 1 unread$/})).toBeVisible();
});

test("follows a new name and icon", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    server!.realm_name = "First new name";
    await page.evaluate(() => {
        electron_bridge.send_event("realm_name", "First new name");
    });
    await expect(shell.getByRole("button", {name: "First new name"})).toBeVisible();

    server!.realm_name = "Second new name";
    await page.evaluate(() => {
        electron_bridge.send_event("realm_icon_url", "/new-icon.png");
    });
    await expect(shell.getByRole("button", {name: "Second new name"})).toBeVisible();
});

test("learns who is logged in", async ({app, servers, user_data_directory}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    servers[0]!.users.set("1", {full_name: "Ada Lovelace", delivery_email: "ada@example.com"});
    await page.evaluate(async () => cookieStore.set("login", "1"));
    await page.reload();
    const file_path = path.join(user_data_directory, "state", "organizations.json");
    await expect
        .poll(async () => fs.readFile(file_path, "utf8"))
        .toMatch(/"full_name": "Ada Lovelace",\s*"email": "ada@example.com"/);
});

test("another site in the same view has no bridge", async ({app, servers}) => {
    const [server] = servers;
    const page = await page_helpers.wait_for_page(app, server!.url);
    expect(await page.evaluate(() => "electron_bridge" in window)).toBe(true);

    const other_url = `${server!.url.replace("localhost", "127.0.0.1")}/`;
    server!.redirects.set("/start-login", other_url);
    await page.evaluate(() => {
        window.location.assign("/start-login");
    });
    await page.waitForURL(other_url);
    expect(await page.evaluate(() => "electron_bridge" in window)).toBe(false);
});

test("tells the web app when nobody is using the computer", async ({app, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const is_idle = async (): Promise<boolean> =>
        page.evaluate(() => electron_bridge.get_idle_on_system());
    async function set_idle_seconds(idle_seconds: number, event: string): Promise<void> {
        await app.evaluate(
            ({powerMonitor}, options) => {
                powerMonitor.getSystemIdleTime = () => options.idle_seconds;
                // The app checks at once when this happens.
                powerMonitor.emit(options.event);
            },
            {idle_seconds, event},
        );
    }

    await set_idle_seconds(299, "unlock-screen");
    // The page may still have the real time, so wait for this one.
    await expect
        .poll(async () => {
            const last_active_at = await page.evaluate(() =>
                electron_bridge.get_last_active_on_system(),
            );
            return Date.now() - last_active_at;
        })
        .toBeGreaterThanOrEqual(299_000);
    expect(await is_idle()).toBe(false);

    await set_idle_seconds(300, "unlock-screen");
    await expect.poll(is_idle).toBe(true);
    await set_idle_seconds(0, "unlock-screen");
    await expect.poll(is_idle).toBe(false);
    await set_idle_seconds(0, "lock-screen");
    await expect.poll(is_idle).toBe(true);
});

test("ignores messages from other sites", async ({app, shell, servers}) => {
    const {url} = servers[0]!;
    await page_helpers.wait_for_page(app, url);
    // Other sites do not get the bridge, so send the message without it.
    const web_contents = await page_helpers.get_web_contents(app, url);
    async function send_unread_count(origin: string, unread_count: number): Promise<void> {
        await web_contents.evaluate(
            ({ipc}, options) => {
                ipc.emit(
                    "page-message:unread_count",
                    {senderFrame: {parent: null, origin: options.origin}},
                    options.unread_count,
                );
            },
            {origin, unread_count},
        );
    }
    await send_unread_count(url, 1);
    await send_unread_count("https://example.com", 2);
    await expect(shell.getByRole("button", {name: /^.Example., 1 unread$/})).toBeVisible();
});

test("passes commands from the app to the web app", async ({app, servers}) => {
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const received = await page.evaluateHandle(() => {
        const commands: string[] = [];
        for (const command of ["logout", "show-keyboard-shortcuts"]) {
            electron_bridge.on_event(command, () => {
                commands.push(command);
            });
        }
        return commands;
    });
    // The menu sends this.
    const web_contents = await page_helpers.get_web_contents(app, servers[0]!.url);
    await web_contents.evaluate((contents) => {
        contents.send("web-app-command", "show-keyboard-shortcuts");
    });
    await expect.poll(async () => received.jsonValue()).toEqual(["show-keyboard-shortcuts"]);
});
