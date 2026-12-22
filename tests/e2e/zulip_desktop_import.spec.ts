import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
    test as base,
    delete_directory,
    expect,
    read_start_messages,
    wait_for_page,
} from "./lib/fixtures.ts";

const OLD_BOUNDS = {x: 120, y: 90, width: 800, height: 500};

// Starts the app with the files of zulip-desktop, and none of its own.
const test = base.extend<{unreadable_entries: unknown[]}>({
    unreadable_entries: [[], {option: true}],
    async user_data_directory({servers, unreadable_entries}, use) {
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), "zulip-desktop-test-"));
        await fs.mkdir(path.join(directory, "config"));
        await fs.writeFile(
            path.join(directory, "config", "domain.json"),
            JSON.stringify({
                domains: [
                    ...servers.map(({realm_name, url}) => ({
                        url,
                        alias: realm_name,
                        icon: "../renderer/img/icon.png",
                        zulipVersion: "12.0",
                        zulipFeatureLevel: 400,
                    })),
                    ...unreadable_entries,
                ],
            }),
        );
        await fs.writeFile(
            path.join(directory, "config", "settings.json"),
            JSON.stringify({lastActiveTab: 1, quitOnClose: true}),
        );
        await fs.writeFile(
            path.join(directory, "config", "window-state.json"),
            JSON.stringify({...OLD_BOUNDS, isMaximized: false, isFullScreen: false}),
        );
        await use(directory);
        await delete_directory(directory);
    },
});

test.use({organization_names: ["First", "Second"]});

test("the first start takes over from zulip-desktop", async ({app, shell, servers}) => {
    await expect(shell.getByRole("button", {name: "First"})).toBeVisible();
    await expect(shell.getByRole("button", {name: "Second"})).toHaveAttribute(
        "aria-current",
        "page",
    );
    const {settings} = await shell.evaluate(async () => desktop_app.get_state());
    expect(settings.quit_on_close).toBe(true);
    expect(
        await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.getBounds()),
    ).toEqual(OLD_BOUNDS);

    // The page has to use the session that holds the user's login.
    const page = await wait_for_page(app, servers[0]!.url);
    await page.evaluate(async () => cookieStore.set("login", "secret"));
    const cookie_names = await app.evaluate(async ({session}) => {
        const cookies = await session.fromPartition("persist:webviewsession").cookies.get({});
        return cookies.map(({name}) => name);
    });
    expect(cookie_names).toEqual(["login"]);
});

test("the icons come from the servers", async ({app, servers, user_data_directory}) => {
    await wait_for_page(app, servers[0]!.url);
    await expect(async () => {
        const content = await fs.readFile(
            path.join(user_data_directory, "state", "organizations.json"),
            "utf8",
        );
        expect(JSON.parse(content)).toMatchObject({
            organizations: servers.map(({url}) => ({icon_url: `${url}/icon.png`})),
        });
    }).toPass();
});

test.describe("with an organization that cannot be read", () => {
    test.use({unreadable_entries: [{url: "chat.example.com", alias: "Third"}]});

    test("the user hears about it when the window opens", async ({
        app,
        shell,
        user_data_directory,
    }) => {
        await expect(shell.getByRole("button", {name: "Second"})).toBeVisible();
        expect(await read_start_messages(app)).toEqual([
            expect.objectContaining({
                message: "Some of your organizations are missing",
                detail: expect.stringContaining(path.join(user_data_directory, "config")),
            }),
        ]);
    });
});
