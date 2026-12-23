import fs from "node:fs/promises";
import path from "node:path";

import {expect, test, wait_for_page} from "./lib/fixtures.ts";

test.use({organization_names: ["Example"]});

test("shows the unread count until the page changes", async ({app, shell, servers}) => {
    const page = await wait_for_page(app, servers[0]!.url);
    await page.evaluate(() => {
        electron_bridge.send_event("total_unread_count", 2);
    });
    await expect(shell.getByRole("button", {name: /^.Example., 2 unread$/})).toBeVisible();

    await page.reload();
    await expect(shell.getByRole("button", {name: "Example", exact: true})).toBeVisible();
});

test("ignores invalid and unknown events", async ({app, shell, servers, app_errors}) => {
    app_errors.expect("A page sent an invalid unread_count.");
    const page = await wait_for_page(app, servers[0]!.url);
    await page.evaluate(() => {
        electron_bridge.send_event("total_unread_count", 1);
        electron_bridge.send_event("total_unread_count", "2");
        electron_bridge.send_event("unknown_event");
    });
    await expect(shell.getByRole("button", {name: /^.Example., 1 unread$/})).toBeVisible();
});

test("follows a new name and icon", async ({app, shell, servers}) => {
    const [server] = servers;
    const page = await wait_for_page(app, server!.url);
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
    const page = await wait_for_page(app, servers[0]!.url);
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
    const page = await wait_for_page(app, server!.url);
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
    const page = await wait_for_page(app, servers[0]!.url);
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
    await wait_for_page(app, url);
    // Other sites do not get the bridge, so send the message without it.
    async function send_unread_count(origin: string, unread_count: number): Promise<void> {
        await app.evaluate(
            ({webContents}, options) => {
                webContents
                    .getAllWebContents()
                    .find((contents) => contents.getURL().startsWith(options.url))!
                    .ipc.emit(
                        "page-message:unread_count",
                        {senderFrame: {parent: null, origin: options.origin}},
                        options.unread_count,
                    );
            },
            {url, origin, unread_count},
        );
    }
    await send_unread_count(url, 1);
    await send_unread_count("https://example.com", 2);
    await expect(shell.getByRole("button", {name: /^.Example., 1 unread$/})).toBeVisible();
});

test("passes commands from the app to the web app", async ({app, servers}) => {
    const page = await wait_for_page(app, servers[0]!.url);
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
    await app.evaluate(({webContents}, url) => {
        webContents
            .getAllWebContents()
            .find((contents) => contents.getURL().startsWith(url))!
            .send("web-app-command", "show-keyboard-shortcuts");
    }, servers[0]!.url);
    await expect.poll(async () => received.jsonValue()).toEqual(["show-keyboard-shortcuts"]);
});
