import type {ElectronApplication, Page} from "@playwright/test";

import {expect, test} from "./lib/fixtures.ts";
import * as page_helpers from "./lib/page_helpers.ts";
import * as stand_ins from "./lib/stand_ins.ts";

test.use({organization_names: ["First", "Second"]});

async function record_badge(app: ElectronApplication): Promise<() => Promise<number>> {
    const record = await app.evaluateHandle(({app}) => {
        const badge = {count: 0};
        app.setBadgeCount = (count) => {
            badge.count = count!;
            return true;
        };
        return badge;
    });
    return async () => record.evaluate(({count}) => count);
}

async function set_unread_count(page: Page, unread_count: number): Promise<void> {
    await page.evaluate((count) => {
        electron_bridge.send_event("total_unread_count", count);
    }, unread_count);
}

test("the badge counts the unread messages of all organizations", async ({app, servers, shell}) => {
    test.skip(process.platform === "win32");
    const badge_count = await record_badge(app);
    const [first_page, second_page] = await Promise.all(
        servers.map(async (server) => page_helpers.wait_for_page(app, server.url)),
    );
    await set_unread_count(first_page!, 2);
    await set_unread_count(second_page!, 3);
    await expect.poll(badge_count).toBe(5);

    await shell.evaluate(async () => desktop_app.update_settings({show_badge: false}));
    await expect.poll(badge_count).toBe(0);
    await shell.evaluate(async () => desktop_app.update_settings({show_badge: true}));
    await expect.poll(badge_count).toBe(5);

    await stand_ins.answer_questions(app, "Disconnect");
    await shell.evaluate(async () =>
        desktop_app.disconnect_organization({organization_id: "id-of-Second"}),
    );
    await expect.poll(badge_count).toBe(2);
});

test("the taskbar icon of Windows shows a picture of the number", async ({app, servers}) => {
    test.skip(process.platform !== "win32");
    const page = await page_helpers.wait_for_page(app, servers[0]!.url);
    const record = await app.evaluateHandle(({BrowserWindow}) => {
        const badge = {description: "", width: 0};
        BrowserWindow.getAllWindows()[0]!.setOverlayIcon = (image, description) => {
            badge.description = description;
            badge.width = image?.getSize().width ?? 0;
        };
        return badge;
    });
    await set_unread_count(page, 1);
    await expect
        .poll(async () => record.jsonValue())
        .toEqual({description: "1 unread message", width: 128});
    // Hiding the window removes the picture.
    await app.evaluate(({BrowserWindow}) => {
        BrowserWindow.getAllWindows()[0]!.setOverlayIcon(null, "");
    });
    await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0]!.emit("show"));
    expect(await record.jsonValue()).toEqual({description: "1 unread message", width: 128});
    await set_unread_count(page, 150);
    await expect
        .poll(async () => record.jsonValue())
        .toEqual({description: "150 unread messages", width: 128});
    await set_unread_count(page, 0);
    await expect.poll(async () => record.jsonValue()).toEqual({description: "", width: 0});
});

async function record_flashes(app: ElectronApplication): Promise<() => Promise<number>> {
    const record = await app.evaluateHandle(({BrowserWindow}) => {
        const taskbar = {flash_count: 0};
        BrowserWindow.getAllWindows()[0]!.flashFrame = (is_flashing) => {
            taskbar.flash_count += is_flashing ? 1 : 0;
        };
        return taskbar;
    });
    return async () => record.evaluate(({flash_count}) => flash_count);
}

async function unread_counts(shell: Page): Promise<number[]> {
    const {organizations} = await shell.evaluate(async () => desktop_app.get_state());
    return organizations.map(({unread_count}) => unread_count);
}

test.describe("with messages that were unread before the app started", () => {
    test.beforeEach(({servers}) => {
        // The web app sends the first count while it loads.
        servers[1]!.page_html =
            "<script>electron_bridge.send_event('total_unread_count', 5);</script>";
    });

    test("the taskbar button of Windows flashes for new messages", async ({
        app,
        servers,
        shell,
    }) => {
        test.skip(process.platform !== "win32");
        const [read_page, unread_page] = await Promise.all(
            servers.map(async ({url}) => page_helpers.wait_for_page(app, url)),
        );
        const flashes = await record_flashes(app);
        await Promise.all([read_page!.waitForLoadState(), unread_page!.waitForLoadState()]);
        await expect.poll(async () => unread_counts(shell)).toEqual([0, 5]);
        expect(await flashes()).toBe(0);

        // The web app sends nothing before this if everything was read.
        await set_unread_count(read_page!, 1);
        await expect.poll(flashes).toBe(1);
        await set_unread_count(unread_page!, 6);
        await expect.poll(flashes).toBe(2);
        await set_unread_count(unread_page!, 2);
        await expect.poll(async () => unread_counts(shell)).toEqual([1, 2]);
        await shell.evaluate(async () => desktop_app.update_settings({do_not_disturb: true}));
        await set_unread_count(unread_page!, 3);
        await expect.poll(async () => unread_counts(shell)).toEqual([1, 3]);
        expect(await flashes()).toBe(2);
    });

    test("the taskbar button of Windows does not flash when the web app reloads itself", async ({
        app,
        servers,
        shell,
    }) => {
        test.skip(process.platform !== "win32");
        const server = servers[1]!;
        const page = await page_helpers.wait_for_page(app, server.url);
        const flash_count = await record_flashes(app);
        await expect.poll(async () => unread_counts(shell)).toEqual([0, 5]);
        // Such a reload shows the page before it asks the server for the count.
        server.page_html = "";
        await page.goto(`${server.url}/?state_data=deferred`);
        await expect.poll(async () => unread_counts(shell)).toEqual([0, 0]);
        await set_unread_count(page, 5);
        await expect.poll(async () => unread_counts(shell)).toEqual([0, 5]);
        expect(await flash_count()).toBe(0);
        await set_unread_count(page, 6);
        await expect.poll(flash_count).toBe(1);
        // The user has read everything on another device.
        await page.goto(server.url);
        await expect.poll(async () => unread_counts(shell)).toEqual([0, 0]);
        await set_unread_count(page, 1);
        await expect.poll(flash_count).toBe(2);
    });
});
