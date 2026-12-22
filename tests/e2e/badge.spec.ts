import type {ElectronApplication, Page} from "@playwright/test";

import {expect, test, wait_for_page} from "./lib/fixtures.ts";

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
        servers.map(async (server) => wait_for_page(app, server.url)),
    );
    await set_unread_count(first_page!, 2);
    await set_unread_count(second_page!, 3);
    await expect.poll(badge_count).toBe(5);

    await shell.evaluate(async () => desktop_app.update_settings({show_badge: false}));
    await expect.poll(badge_count).toBe(0);
    await shell.evaluate(async () => desktop_app.update_settings({show_badge: true}));
    await expect.poll(badge_count).toBe(5);

    await shell.evaluate(async () =>
        desktop_app.remove_organization({organization_id: "id-of-Second"}),
    );
    await expect.poll(badge_count).toBe(2);
});

test("the taskbar icon of Windows shows a picture of the number", async ({app, servers}) => {
    test.skip(process.platform !== "win32");
    const page = await wait_for_page(app, servers[0]!.url);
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
